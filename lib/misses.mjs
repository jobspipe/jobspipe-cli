import { narrows } from "./filters.mjs";
import { filterCommand, flagCommand } from "./shell.mjs";
import { cleanText } from "./table.mjs";
import { knownLevel, knownSource, similarLevel, similarSource } from "./values.mjs";

const MOST_HINTS = 3;
const GROUPING = ["group_by", "interval", "limit", "order", "include_total_results"];

function without(body, ...fields) {
  return Object.fromEntries(Object.entries(body).filter(([field]) => !fields.includes(field)));
}

function repaired(body, field, isKnown, similar) {
  const values = [...new Set(body[field].map((value) => (isKnown(value) ? value : similar(value))).filter(Boolean))];
  return values.length ? { ...body, [field]: values } : without(body, field);
}

function wrongNames(values, isKnown, similar, what) {
  return values.filter((value) => !isKnown(value)).map((value) => {
    const guess = similar(value);
    return `"${cleanText(value)}" ${what}${guess ? `. The closest is ${guess}` : ""}`;
  }).join(". ");
}

function sourceMiss(body) {
  const field = "source_or";
  const wrong = wrongNames(body[field], knownSource, similarSource, "may not be a source name");
  if (wrong) return { hint: wrong, body: repaired(body, field, knownSource, similarSource) };
  return { hint: `--source keeps only postings from ${body[field].map(cleanText).join(" or ")}`, body: without(body, field) };
}

function levelMiss(body) {
  const field = "job_seniority_or";
  const wrong = wrongNames(body[field], knownLevel, similarLevel, "is not a level postings use");
  if (wrong) return { hint: wrong, body: repaired(body, field, knownLevel, similarLevel) };
  return { hint: "--seniority leaves out every posting that does not state a level", body: without(body, field) };
}

function arrangementMiss(body) {
  const rest = without(body, "work_arrangement_or");
  const isRemote = body.work_arrangement_or.join() === "remote";
  return { hint: "--work-arrangement matches only postings that state one, about 21%", body: isRemote ? { ...rest, remote: true } : rest };
}

function siteName(domain) {
  return cleanText(domain).replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").split(/[./]/)[0];
}

function windowMiss(body) {
  const days = body.posted_at_max_age_days;
  if (days !== undefined) {
    const rest = without(body, "posted_at_max_age_days");
    return { hint: `--max-age-days keeps only the last ${days} days`, body: days < 30 ? { ...rest, posted_at_max_age_days: 30 } : rest };
  }
  return { hint: "--since and --until keep only postings from those days", body: without(body, "posted_at_gte", "posted_at_lte") };
}

function otherMiss(body) {
  const field = Object.keys(without(body, ...PLAIN_FIELDS)).find((name) => narrows({ [name]: body[name] }));
  return { hint: `${field} may leave out too much`, body: without(body, field) };
}

function titleMiss(body) {
  const [title] = body.job_title_or;
  const words = String(title).trim().split(/\s+/);
  const hint = `--title needs the whole phrase in the job title, "${cleanText(title)}"`;
  return words.length > 2 ? { hint, body: { ...body, job_title_or: [words.slice(1).join(" ")] } } : { hint, command: flagCommand("plan", [title], {}) };
}

const MISSES = [
  [["source_or"], sourceMiss],
  [["work_arrangement_or"], arrangementMiss],
  [["min_salary_usd"], (body) => ({ hint: "--min-salary leaves out every posting that does not state its pay", body: without(body, "min_salary_usd") })],
  [["company_domain_or"], (body) => ({
    hint: "--company-domain needs the exact website the company's profile carries",
    body: { ...without(body, "company_domain_or"), company_name_partial_match_or: body.company_domain_or.map(siteName) },
  })],
  [["company_name_or"], (body) => ({
    hint: "--company has to match the company name from its first word",
    body: { ...without(body, "company_name_or"), company_name_partial_match_or: body.company_name_or },
  })],
  [["job_seniority_or"], levelMiss],
  [["employment_type_or"], (body) => ({ hint: "--employment-type leaves out every posting that states no type, about 27%", body: without(body, "employment_type_or") })],
  [["city_or"], (body) => ({ hint: "--city needs the whole city name", body: { ...without(body, "city_or"), job_location_or: body.city_or } })],
  [["region_or"], (body) => ({ hint: "--region needs a code such as US-NY", body: without(body, "region_or") })],
  [["posted_at_max_age_days", "posted_at_gte", "posted_at_lte"], windowMiss],
  [["remote"], (body) => ({ hint: `--${body.remote ? "" : "no-"}remote filters on what the posting says about remote work`, body: without(body, "remote") })],
  [["description_or"], (body) => ({ hint: "--description needs every word of the phrase in the posting", body: without(body, "description_or") })],
  [["job_location_or"], (body) => ({ hint: "--location has to match the city or region the posting names", body: without(body, "job_location_or") })],
];
const PLAIN_FIELDS = [
  ...MISSES.flatMap(([fields]) => fields), ...GROUPING, "job_title_or", "job_country_code_or", "company_name_partial_match_or",
];

function searchMiss(command, body) {
  const found = MISSES.filter(([fields]) => fields.some((field) => narrows({ [field]: body[field] ?? null }))).map(([, explain]) => explain(body));
  if (narrows(without(body, ...PLAIN_FIELDS))) found.push(otherMiss(body));
  if (body.job_title_or?.length) found.push(titleMiss(body));
  const looser = found.find((miss) => miss.command || narrows(miss.body));
  return {
    hints: found.slice(0, MOST_HINTS).map(({ hint }) => hint),
    next: looser ? [looser.command ?? filterCommand(command, looser.body)] : [],
  };
}

const FLAG_MISSES = {
  layoffs: [
    ["company", (value) => (/^\d+$|\./.test(value) ? "--company keeps only notices matched to that company" : `--company needs a website domain or a company key, not the name "${cleanText(value)}"`)],
    ["min-employees", () => "--min-employees leaves out every notice that states no number"],
    ["kind", () => "--kind leaves out notices that do not say which kind they are"],
    ["until", () => "--until leaves out later notices"],
    ["since", () => "--since leaves out earlier notices"],
    ["state", () => "--state takes two-letter US states"],
  ],
  salary: [
    ["city", () => "--city leaves too few postings that state pay"],
    ["seniority", () => "--seniority leaves out every posting that does not state a level"],
    ["window-days", () => "--window-days reads only recent postings"],
    ["country", () => "--country leaves too few postings that state pay"],
  ],
  tech: [["country", () => "--country keeps only companies whose postings there name the technology"]],
};

function flagMiss(command, { flags, positionals }) {
  const found = FLAG_MISSES[command].filter(([flag]) => flags[flag]);
  if (!found.length) return undefined;
  const { [found[0][0]]: _dropped, ...rest } = flags;
  return { hints: found.slice(0, MOST_HINTS).map(([flag, explain]) => explain(flags[flag].at(-1))), next: [flagCommand(command, positionals, rest)] };
}

const LAST_RESORT = {
  tech: ({ positionals: [name] }) => ({
    hints: [`No posting names "${cleanText(name)}" as a technology. Check the spelling`],
    next: [filterCommand("jobs", { description_or: [name] })],
  }),
  stack: ({ flags, positionals }) => ({
    hints: ["The page may build itself in the browser, or block scanners"],
    next: flags.mode?.at(-1) === "render" ? [] : [flagCommand("stack", positionals, { ...flags, mode: ["render"] })],
  }),
};

export function explainMiss(command, context) {
  if (["jobs", "count", "companies"].includes(command)) return searchMiss(command, context.request.body);
  const flagged = FLAG_MISSES[command] && flagMiss(command, context);
  return flagged ?? LAST_RESORT[command]?.(context) ?? { hints: [], next: [] };
}
