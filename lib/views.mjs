import { agoText, cellText, dayBefore, groupedNumber, isMissing, isoDay, money, payRange, plural, recordsOf, relativeDate } from "./format.mjs";
import { filterCommand, flagCommand } from "./shell.mjs";
import { cleanText, displayWidth, pad, renderTable, wrapText } from "./table.mjs";

const LONGEST_VALUE = 200;
const COMPANY_KEY = /^(\d{1,20}|g-[A-Za-z0-9]{20})$/i;
const place = (...parts) => parts.filter(Boolean).join(", ");
const top = (list, count) => (list ?? []).filter((item) => !isMissing(item)).slice(0, count);

function tidyValue(value) {
  if (typeof value === "string") {
    const text = cleanText(value);
    return text.length > LONGEST_VALUE && !/^https?:/.test(text) ? `${text.slice(0, LONGEST_VALUE)}…` : text;
  }
  if (Array.isArray(value)) return value.map(tidyValue);
  return value && typeof value === "object" ? tidy(value) : value;
}

export function tidy(record) {
  const entries = Object.entries(record).map(([key, value]) => [key, tidyValue(value)]);
  return Object.fromEntries(entries.filter(([, value]) => !isMissing(value) && !(typeof value === "object" && !Object.keys(value).length)));
}

const pickFrom = (record, fields) => Object.fromEntries(fields.map((field) => [field, record?.[field]]));

const topOf = (list, count, fields) => top(list, count).map((row) => pickFrom(row, fields));

export function factLines(pairs, { width, paint }) {
  const shown = pairs.map(([label, value]) => [cleanText(label), cellText(value)]).filter(([, value]) => value);
  const labelWidth = Math.min(Math.max(0, ...shown.map(([label]) => displayWidth(label))), Math.floor(width / 2));
  return shown.flatMap(([label, value]) => {
    const labels = wrapText(label, labelWidth);
    const values = wrapText(value, width - labelWidth - 2);
    return Array.from({ length: Math.max(labels.length, values.length) }, (_, i) => `${paint.dim(pad(labels[i] ?? "", labelWidth))}  ${values[i] ?? ""}`.trimEnd());
  });
}

const heading = (text, { width, paint }) => wrapText(cleanText(text), width).map(paint.bold);

function companyCommand(key) {
  return COMPANY_KEY.test(key ?? "") ? [`jobspipe company ${key}`] : [];
}

function nextPage(name, { flags, positionals, result }) {
  const { next_cursor: cursor, next_offset: offset } = result.metadata ?? {};
  const { offset: _skipped, ...rest } = flags;
  if (cursor) return [flagCommand(name, positionals, { ...rest, cursor: [cursor] })];
  return Number.isInteger(offset) ? [flagCommand(name, positionals, { ...rest, offset: [offset] })] : [];
}

const numbered = (first) => ({ header: "#", align: "right", style: "purple", value: (_row, i) => `${first + i}` });
const age = (header, field, optional) => ({ header, align: "right", style: "dim", optional, value: (row) => relativeDate(row[field]) });
const count = (header, field, optional) => ({ header, align: "right", optional, value: (row) => (isMissing(row[field]) ? "" : groupedNumber(row[field])) });

function companyRows(nodes) {
  return recordsOf(nodes).flatMap((node) => [...(node.key || !node.has_children ? [node] : []), ...companyRows(node.children)]);
}

const ofTotal = (shown, total, number) => (total > shown ? `${number(shown)} of ${number(total)}` : number(shown));

function listLead(noun, { rows, first, result, number }) {
  const metadata = result.metadata ?? {};
  const total = metadata.total_results ?? metadata.total_companies;
  const isMore = metadata.next_cursor || Number.isInteger(metadata.next_offset);
  const [one, many] = noun;
  const range = `${many[0].toUpperCase()}${many.slice(1)} ${number(first)} to ${number(first + rows.length - 1)}`;
  return `${first > 1 ? range : `${ofTotal(rows.length, total, number)} ${rows.length === 1 && !(total > 1) ? one : many}`}${isMore ? ", more available" : ""}`;
}

const list = (noun, view) => ({ noun, rows: (result) => recordsOf(result.data), lead: (context) => listLead(noun, context), next: () => [], ...view });

const groupName = (value) => (isMissing(value) ? "not stated" : value);
const dimensionsOf = ({ result, rows }) => result.metadata?.group_by ?? Object.keys(rows[0]?.key ?? {});

const percent = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "");

function trimmedCompany({ key, header, trends, subsidiaries, tech_changes: tech, facts, offices, peers, layoffs, hiring_monthly: monthly }) {
  const shortTrends = trends && {
    momentum: pickFrom(trends.momentum, ["company_growth", "industry_growth", "percentile"]),
    function_mix: { functions: topOf(trends.function_mix?.functions, 5, ["job_function", "recent", "prior"]) },
    footprint: { countries: topOf(trends.footprint?.countries, 5, ["country_code", "open_jobs"]) },
  };
  return tidy({
    key,
    ...pickFrom(header, ["name", "domain", "industry", "employee_count", "revenue_usd", "hq_city", "hq_country", "founded", "open_jobs", "total_jobs", "countries"]),
    last_posted: isoDay(header?.last_posted),
    trends: shortTrends,
    tech_changes: tech && { new_technologies: topOf(tech.new_technologies, 10, ["slug", "jobs"]) },
    layoffs: layoffs?.last_12_months?.notices ? { last_12_months: layoffs.last_12_months } : undefined,
    hiring_monthly: { months: monthly?.months?.slice(-3).map((row) => ({ ...row, partial: row.partial || undefined })) },
    facts: facts && pickFrom(facts, ["ownership", "ticker", "funding_total_usd", "last_funding_date"]),
    subsidiaries: { companies: topOf(subsidiaries?.companies, 5, ["key", "name", "open_jobs"]) },
    offices: { countries: top(offices?.countries, 5) },
    peers: { companies: topOf(peers?.companies, 5, ["key", "name", "open_jobs"]) },
  });
}

function companyPage({ rows: [row] }, screen) {
  const company = trimmedCompany(row);
  return [
    ...heading(company.name ?? company.key, screen),
    ...factLines([
      ["Open jobs", !isMissing(company.open_jobs) && `${groupedNumber(company.open_jobs)}${company.countries ? ` in ${plural(company.countries, ["country", "countries"], groupedNumber)}` : ""}`],
      ["Newest job", agoText(company.last_posted)],
      ["Hiring most in", company.trends?.function_mix?.functions.map((mix) => `${mix.job_function} (${mix.recent})`)],
      ["Where", company.trends?.footprint?.countries.map((country) => `${country.country_code} (${country.open_jobs})`)],
      ["Website", company.domain],
      ["Industry", company.industry],
      ["Based in", place(company.hq_city, company.hq_country)],
      ["Staff", company.employee_count && groupedNumber(company.employee_count)],
      ["Founded", company.founded],
      ["New technologies", top(row.tech_changes?.new_technologies, 10).map(({ name, slug }) => name ?? slug)],
      ["Layoffs, 12 months", company.layoffs && `${plural(company.layoffs.last_12_months.notices, ["notice", "notices"])}, ${groupedNumber(company.layoffs.last_12_months.employees)} people`],
      ["Similar", company.peers?.companies.map(({ name }) => name)],
      ["Key", company.key],
    ].filter(([, value]) => value), screen),
  ];
}

function changedParts({ company, since, until, roles_opened: opened, roles_closed: closed, technologies_first_seen: tech, layoffs, hiring_trend: trend }) {
  const roles = (part, fields) => (part?.total ? { total: part.total, by_function: part.by_function, newest: topOf(part.newest, 5, fields) } : undefined);
  return tidy({
    company,
    since,
    until,
    roles_opened: roles(opened, ["id", "title", "location", "posted_at"]),
    roles_closed: roles(closed, ["id", "title", "location", "closed_at"]),
    technologies_first_seen: tech?.total ? { total: tech.total, technologies: topOf(tech.technologies, 10, ["slug", "tier", "jobs"]) } : undefined,
    layoffs: layoffs?.total ? { ...layoffs, notices: top(layoffs.notices, 5) } : undefined,
    hiring_trend: trend && pickFrom(trend, ["postings_in_window", "postings_in_previous_window", "change_pct"]),
  });
}

function changesPage({ result }, screen) {
  const newest = top(result.roles_opened?.newest, 10);
  const technologies = top(result.technologies_first_seen?.technologies, 10).map(({ name, slug }) => name ?? slug);
  const columns = [
    { header: "Newest roles", value: (role) => role.title, flex: 1, min: 14 },
    { header: "Location", value: (role) => role.location, flex: 1, min: 10, optional: 1 },
    age("Posted", "posted_at", 2),
  ];
  return [
    ...heading(`${result.company?.name ?? "This company"} since ${result.since}`, screen),
    ...top(result.summary, 20).flatMap((sentence) => wrapText(cleanText(sentence), screen.width)),
    ...(technologies.length ? ["", ...factLines([["New technologies", technologies]], screen)] : []),
    ...(newest.length ? ["", ...renderTable({ columns, rows: newest, ...screen })] : []),
  ];
}

function salaryPage({ result }, screen) {
  const { percentiles: at, currency } = result;
  const pay = (key) => money(at[key], currency);
  return [
    ...heading([place(cleanText(result.occupation_label) || "Advertised pay", result.city, result.country)].join(""), screen),
    ...factLines([
      ["Median", `${pay("p50")} a year`],
      ["Middle half", `${pay("p25")} to ${pay("p75")}`],
      ["Lowest 10%", `up to ${pay("p10")}`],
      ["Highest 10%", `from ${pay("p90")}`],
      ["Based on", `${plural(result.count, ["pay range", "pay ranges"], groupedNumber)}, last ${result.window_days} days, ${result.confidence} confidence`],
    ], screen),
  ];
}

function planPage({ rows, result }, screen) {
  const searches = rows.flatMap(({ label, filters }) => ["", ...heading(label, screen), filterCommand("jobs", { ...filters, limit: 10 }) ?? screen.paint.dim("Not shown as a command, its filters hold control characters")]);
  const notes = top(result.notes, 10).flatMap((note) => wrapText(cleanText(note), screen.width));
  return [...wrapText(cleanText(result.intent), screen.width), ...searches, ...(notes.length ? ["", ...notes.map(screen.paint.dim)] : [])];
}

function accountPage({ result }, screen) {
  const left = isMissing(result.credits_remaining) ? "" : `${groupedNumber(result.credits_remaining)}${result.monthly_credits ? ` of ${groupedNumber(result.monthly_credits)}` : ""}`;
  return factLines([
    ["Account", result.email ?? result.user_id],
    ["Plan", result.plan],
    ["Credits left", left],
    ["Used", !isMissing(result.credits_used) && place(groupedNumber(result.credits_used), result.month)],
    ["Extra credits", result.extra_credits && groupedNumber(result.extra_credits)],
    ["Rows on a page", result.max_results_per_request],
    ["Speed", result.requests_per_second && `${result.requests_per_second} requests a second`],
  ].filter(([, value]) => value), screen);
}

export const VIEWS = {
  jobs: list(["job", "jobs"], {
    brief: (row) => tidy({
      ...pickFrom(row, ["id", "job_title", "company", "location"]),
      remote: row.remote || undefined,
      ...(row.salary_string ? { salary_string: row.salary_string } : pickFrom(row, ["min_annual_salary_usd", "max_annual_salary_usd"])),
      date_posted: isoDay(row.date_posted),
      url: row.url,
    }),
    label: (row) => `${row.job_title} at ${row.company}`,
    link: (row) => row.url ?? row.source_url,
    columns: [
      { header: "Job", style: "bold", flex: 2, min: 16, value: (row) => row.job_title },
      { header: "Company", flex: 1, min: 10, optional: 1, value: (row) => row.company },
      { header: "Location", flex: 1, min: 10, optional: 4, value: (row) => (row.remote && !/remote/i.test(row.location ?? "") ? place(row.location, "remote") : row.location) },
      { header: "Pay", align: "right", optional: 3, value: payRange },
      age("Posted", "date_posted", 2),
    ],
    next: ({ result, isSaved, canContinue, first, rows, request }) => {
      const cursor = result.metadata?.next_cursor;
      const nextPage = canContinue ? "jobspipe jobs --more" : request.rest?.command ?? filterCommand("jobs", { ...request.body, offset: undefined, cursor });
      return [...(cursor ? [nextPage] : []), ...(isSaved && rows.length ? [`jobspipe open ${first}`] : [])];
    },
  }),
  count: list(["job", "jobs"], {
    brief: (row) => row,
    lead: ({ result, rows, number }) => {
      const { total_jobs: total, truncated } = result.metadata ?? {};
      const groups = `${truncated ? "the first " : ""}${plural(rows.length, ["group", "groups"], number)} by ${dimensionsOf({ result, rows }).join(" and ")}`;
      return total === undefined ? groups : `${plural(total, ["job", "jobs"], number)} in ${groups}`;
    },
    columns: (context) => [
      ...dimensionsOf(context).map((name) => ({ header: cleanText(name), style: "bold", flex: 2, min: 12, value: (row) => groupName(row.key?.[name]) })),
      count("Jobs", "jobs"),
      count("Companies", "companies", 2),
      { header: "Share", align: "right", style: "dim", optional: 1, value: (row) => percent(row.jobs, context.result.metadata?.total_jobs) },
    ],
    isUnnumbered: true,
    next: ({ request }) => {
      const { group_by: _by, interval: _interval, limit: _limit, order: _order, ...filters } = request.body;
      return Object.keys(filters).length ? [filterCommand("jobs", { ...filters, limit: 10 })] : [];
    },
  }),
  companies: list(["company", "companies"], {
    rows: (result) => companyRows(result.data),
    brief: (row) => tidy({
      ...pickFrom(row, ["key", "name", "domain", "jobs", "countries", "industry", "employee_count", "hq_city", "hq_country"]),
      last_posted: isoDay(row.last_posted),
    }),
    label: (row) => row.name,
    link: (row) => row.website ?? (row.domain && `https://${row.domain}`),
    columns: [
      { header: "Company", style: "bold", flex: 2, min: 14, value: (row) => row.name },
      count("Jobs", "jobs"),
      { header: "Industry", flex: 1, min: 10, optional: 5, value: (row) => row.industry },
      { header: "Based in", flex: 1, min: 8, optional: 4, value: (row) => place(row.hq_city, row.hq_country) },
      count("Staff", "employee_count", 3),
      age("Newest", "last_posted", 2),
      { header: "Key", style: "dim", optional: 1, value: (row) => row.key },
    ],
    next: (context) => [...companyCommand(context.rows[0]?.key), ...nextPage("companies", context)],
  }),
  company: {
    noun: ["company", "companies"],
    isObject: true,
    rows: (result) => (result.found === false ? [] : [result]),
    brief: trimmedCompany,
    lead: ({ rows: [row], number }) => {
      const { name, key, open_jobs: open, countries } = { key: row.key, ...row.header };
      const where = countries ? ` in ${plural(countries, ["country", "countries"], number)}` : "";
      return `${cleanText(name ?? key)}${isMissing(open) ? "" : ` has ${plural(open, ["open job", "open jobs"], number)}${where}`}`;
    },
    page: companyPage,
    next: ({ rows: [row] }) => (/^\d{1,20}$/.test(row.key ?? "")
      ? [`jobspipe changes ${row.key} --since ${dayBefore(30)}`, filterCommand("jobs", { company_key_or: [row.key], limit: 10 })]
      : []),
  },
  changes: {
    noun: ["change", "changes"],
    isObject: true,
    rows: (result) => [result],
    brief: changedParts,
    lead: ({ result }) => (result.summary?.length ? result.summary.map(cleanText).join(" ").replace(/\.$/, "") : "No changes found"),
    page: changesPage,
    next: ({ result }) => companyCommand(result.company?.key),
  },
  salary: {
    noun: ["pay range", "pay ranges"],
    isObject: true,
    rows: (result) => (result.percentiles ? [result] : []),
    brief: (row) => tidy(pickFrom(row, ["occupation_code", "occupation_label", "country", "city", "window_days", "count", "currency", "percentiles", "confidence"])),
    lead: ({ result, number }) => `Median advertised pay is ${number(result.percentiles.p50)} ${result.currency} a year, from ${plural(result.count, ["pay range", "pay ranges"], number)}, ${result.confidence} confidence`,
    page: salaryPage,
    next: ({ flags }) => (flags.title ? [filterCommand("jobs", { job_title_or: [flags.title.at(-1)], job_country_code_or: flags.country?.slice(-1), limit: 10 })] : []),
  },
  layoffs: list(["layoff notice", "layoff notices"], {
    brief: (row) => tidy({
      ...pickFrom(row, ["id", "employer", "city", "state", "employees", "kind", "notice_date", "effective_date"]),
      company: row.company && pickFrom(row.company, ["key", "domain"]),
    }),
    label: (row) => row.employer,
    link: (row) => row.company?.domain && `https://${row.company.domain}`,
    columns: [
      { header: "Employer", style: "bold", flex: 2, min: 14, value: (row) => row.employer },
      { header: "Where", flex: 1, min: 8, optional: 1, value: (row) => place(row.city, row.state) },
      count("People", "employees"),
      { header: "Kind", optional: 3, value: (row) => row.kind },
      { header: "Takes effect", optional: 4, value: (row) => row.effective_date },
      age("Notice", "notice_date", 2),
    ],
    next: (context) => [...companyCommand(context.rows.find((row) => row.company)?.company.key), ...nextPage("layoffs", context)],
  }),
  stack: list(["technology", "technologies"], {
    isObject: true,
    rows: (result) => recordsOf(result.detected),
    brief: (row) => tidy(pickFrom(row, ["slug", "name", "categories", "confidence", "version"])),
    label: (row) => row.name,
    link: (row) => row.website,
    lead: ({ result, rows, number }) => `${plural(rows.length, ["technology", "technologies"], number)} found on ${cleanText(result.domain)}`,
    columns: [
      { header: "Technology", style: "bold", flex: 2, min: 12, value: (row) => row.name },
      { header: "Category", flex: 1, min: 10, optional: 1, value: (row) => cellText(row.categories) },
      { header: "Version", flex: 1, min: 7, optional: 2, value: (row) => row.version },
      { header: "Sure", align: "right", style: "dim", optional: 3, value: (row) => (isMissing(row.confidence) ? "" : `${row.confidence}%`) },
    ],
    next: ({ result }) => (result.domain ? [filterCommand("jobs", { company_domain_or: [result.domain], limit: 10 })] : []),
  }),
  tech: list(["company", "companies"], {
    brief: (row) => tidy(pickFrom(row, ["id", "name", "domain", "num_jobs_found", "num_jobs_last_30_days", "country_code", "industry", "employee_count"])),
    label: (row) => row.name,
    link: (row) => row.url ?? (row.domain && `https://${row.domain}`),
    columns: [
      { header: "Company", style: "bold", flex: 2, min: 14, value: (row) => row.name },
      count("Jobs naming it", "num_jobs_found"),
      { header: "Website", flex: 1, min: 10, optional: 1, value: (row) => row.domain },
      { header: "Industry", flex: 1, min: 10, optional: 4, value: (row) => row.industry },
      { header: "Country", optional: 3, value: (row) => row.country_code },
      count("Staff", "employee_count", 2),
    ],
    next: (context) => [...companyCommand(context.rows[0]?.id), ...nextPage("tech", context)],
  }),
  plan: {
    noun: ["search", "searches"],
    isObject: true,
    rows: (result) => recordsOf(result.searches),
    brief: (row) => row,
    lead: ({ result, rows, number }) => `${cleanText(result.intent).replace(/\.$/, "")}. ${plural(rows.length, ["search", "searches"], number)} planned`,
    page: planPage,
    notes: (result) => result.notes,
    next: ({ rows: [search] }) => [filterCommand("jobs", { ...search.filters, limit: 10 })],
  },
  account: {
    noun: ["account", "accounts"],
    isObject: true,
    rows: (result) => [result],
    brief: (row) => tidy({
      ...pickFrom(row, ["plan", "credits_remaining", "monthly_credits", "credits_used", "month"]),
      extra_credits: row.extra_credits || undefined,
      ...pickFrom(row, ["max_results_per_request", "requests_per_second", "email"]),
    }),
    lead: ({ result, number }) => (isMissing(result.credits_remaining) ? "Signed in" : `${plural(result.credits_remaining, ["credit", "credits"], number)} left on the ${cleanText(result.plan)} plan`),
    page: accountPage,
    next: () => [],
  },
  feedback: {
    noun: ["report", "reports"],
    isObject: true,
    rows: (result) => [result],
    brief: (row) => tidy(pickFrom(row, ["id"])),
    lead: ({ result }) => cleanText(result.note ?? "Sent").replace(/\.$/, ""),
    page: ({ result }, screen) => wrapText(cleanText(result.note ?? "Sent."), screen.width),
    next: () => [],
  },
};

export function tableOf(view, context, screen) {
  const columns = typeof view.columns === "function" ? view.columns(context) : view.columns;
  return renderTable({ columns: view.isUnnumbered ? columns : [numbered(context.first), ...columns], rows: context.rows, ...screen });
}

export function selectedTable(records, fields, first, screen) {
  const columns = fields.map((field) => ({ header: field, flex: 1, min: 8, value: (row) => cellText(row[field]) }));
  if (columns.length * 10 + 4 > screen.width) return recordBlocks(records, first, screen);
  return renderTable({ columns: [numbered(first), ...columns], rows: records, ...screen });
}

export function recordBlocks(records, first, screen) {
  return records.flatMap((record, i) => [
    ...(i ? [""] : []),
    ...(records.length > 1 ? [screen.paint.purple(`${first + i}`)] : []),
    ...factLines(Object.entries(record), screen),
  ]);
}
