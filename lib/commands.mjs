import { all, last, lastInt } from "./args.mjs";
import { callApi } from "./client.mjs";
import { countryCode } from "./country.mjs";
import { CliError, EXIT, usage } from "./errors.mjs";
import { FILTER_FLAGS, narrows, readFilters } from "./filters.mjs";
import { print } from "./output.mjs";

const DEFAULT_PAGE = 25;
const PAGING = ["limit", "offset", "cursor", "total"];

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

function withQuery(path, query) {
  const text = new URLSearchParams(compact(query)).toString();
  return text ? `${path}?${text}` : path;
}

function onlyArgument(positionals, name) {
  if (!positionals.length) throw usage(`missing ${name}. See jobspipe --help`);
  if (positionals.length > 1) throw usage(`unexpected argument "${positionals[1]}". Put quotes around text with spaces`);
  return positionals[0];
}

function noArguments(positionals) {
  if (positionals.length) throw usage(`unexpected argument "${positionals[0]}"`);
}

function upper(value) {
  return value?.toUpperCase();
}

function countries(flags) {
  return all(flags, "country").map((value) => countryCode(value, "--country"));
}

function domainOf(input) {
  try {
    return new URL(input.includes("://") ? input : `https://${input}`).hostname;
  } catch {
    throw usage(`"${input}" is not a domain`);
  }
}

async function narrowedFilters(flags, positionals) {
  const filters = await readFilters(flags, positionals);
  if (!narrows(filters) && !flags.latest) {
    throw usage("no filter given, so this would pay for the newest postings of any kind. Add a filter such as --title, or --latest if that is what you want");
  }
  return filters;
}

const post = (path, body, credits) => ({ method: "POST", path, body, credits });
const get = (path, credits) => ({ method: "GET", path, credits });

export const DATA_COMMANDS = {
  jobs: {
    usage: "jobs [filters-json | -] [flags]",
    summary: "search job postings, 1 credit each",
    flags: [...FILTER_FLAGS, ...PAGING, "max-results", "latest"],
    async request(flags, positionals) {
      const filters = await narrowedFilters(flags, positionals);
      const wanted = lastInt(flags, "max-results");
      if (wanted !== undefined) filters.limit = Math.min(filters.limit ?? wanted, wanted);
      const perJob = filters.include_technologies ? 2 : 1;
      return { ...post("/v1/jobs/search", filters, (wanted ?? filters.limit ?? DEFAULT_PAGE) * perJob), wanted };
    },
  },
  count: {
    usage: "count --by DIMENSION [filters-json | -] [flags]",
    summary: "count matching jobs by country, skill, month and more, 5 credits",
    flags: ["by", "interval", ...FILTER_FLAGS, "limit"],
    async request(flags, positionals) {
      const by = all(flags, "by").flatMap((list) => list.split(","));
      const filters = await readFilters(flags, positionals);
      if (!by.length && !filters.group_by) throw usage("count needs --by, e.g. --by country");
      const grouping = compact({ group_by: by.length ? by : undefined, interval: last(flags, "interval") });
      return post("/v1/jobs/aggregate", { ...filters, ...grouping }, 5);
    },
  },
  companies: {
    usage: "companies [filters-json | -] [flags]",
    summary: "companies hiring for a search, 3 credits each",
    flags: [...FILTER_FLAGS, ...PAGING, "latest"],
    async request(flags, positionals) {
      const filters = await narrowedFilters(flags, positionals);
      return post("/v1/jobs/companies", filters, (filters.limit ?? DEFAULT_PAGE) * 3);
    },
  },
  company: {
    usage: "company KEY [flags]",
    summary: "one company's hiring page by the key a companies row carries, 3 credits",
    flags: ["sections"],
    request(flags, positionals) {
      const key = encodeURIComponent(onlyArgument(positionals, "the company key"));
      return get(withQuery(`/v1/jobs/companies/${key}`, { sections: last(flags, "sections") }), 3);
    },
  },
  changes: {
    usage: "changes KEY --since DATE",
    summary: "what changed at a company since a day, 3 credits",
    flags: ["since"],
    request(flags, positionals) {
      const key = encodeURIComponent(onlyArgument(positionals, "the company key"));
      const since = last(flags, "since");
      if (!since) throw usage("changes needs --since, e.g. --since 2026-12-01");
      return get(withQuery(`/v1/jobs/companies/${key}/changes`, { since }), 3);
    },
  },
  salary: {
    usage: "salary --title T [flags]",
    summary: "advertised pay percentiles for a role, 3 credits",
    flags: ["title", "occupation", "country", "city", "seniority", "window-days"],
    request(flags, positionals) {
      noArguments(positionals);
      const title = last(flags, "title");
      const occupation = last(flags, "occupation");
      if (!title && !occupation) throw usage("salary needs --title or --occupation");
      const body = compact({
        title,
        occupation_code: occupation,
        country: countries(flags).at(-1),
        city: last(flags, "city"),
        seniority: last(flags, "seniority"),
        window_days: lastInt(flags, "window-days"),
      });
      return post("/v1/insights/salary/benchmark", body, 3);
    },
  },
  layoffs: {
    usage: "layoffs [flags]",
    summary: "US WARN Act layoff notices, 1 credit each",
    flags: ["state", "company", "since", "until", "min-employees", "kind", "limit", "offset"],
    request(flags, positionals) {
      noArguments(positionals);
      const query = {
        state: upper(last(flags, "state")),
        company: last(flags, "company"),
        notice_date_gte: last(flags, "since"),
        notice_date_lte: last(flags, "until"),
        min_employees: last(flags, "min-employees"),
        kind: last(flags, "kind"),
        limit: last(flags, "limit"),
        offset: last(flags, "offset"),
      };
      return get(withQuery("/v1/layoffs", query), lastInt(flags, "limit") ?? DEFAULT_PAGE);
    },
  },
  stack: {
    usage: "stack DOMAIN [--mode MODE]",
    summary: "the technologies a domain runs, up to 5 credits",
    flags: ["mode"],
    request(flags, positionals) {
      const domain = domainOf(onlyArgument(positionals, "the domain"));
      return post("/v1/stack/scan", compact({ domain, mode: last(flags, "mode") }), 5);
    },
  },
  tech: {
    usage: "tech TECHNOLOGY... [flags]",
    summary: "companies whose job postings show they use a technology, 3 credits each",
    flags: ["country", "limit", "cursor", "total"],
    request(flags, positionals) {
      if (!positionals.length) throw usage("missing the technology, e.g. jobspipe tech snowflake");
      const codes = countries(flags);
      const body = compact({
        company_technology_slug_or: positionals,
        company_country_code_or: codes.length ? codes : undefined,
        limit: lastInt(flags, "limit"),
        cursor: last(flags, "cursor"),
        include_total_results: flags.total ? true : undefined,
      });
      return post("/v1/companies/search", body, (body.limit ?? DEFAULT_PAGE) * 3);
    },
  },
  plan: {
    usage: 'plan "REQUEST"',
    summary: "turn a sentence into search filters, free",
    flags: [],
    request: (flags, positionals) => post("/v1/jobs/plan", { query: onlyArgument(positionals, "the request") }, 0),
  },
  account: {
    usage: "account",
    summary: "your plan and the credits left, free",
    flags: [],
    request(flags, positionals) {
      noArguments(positionals);
      return get("/v1/account", 0);
    },
  },
  feedback: {
    usage: 'feedback "MESSAGE" --category C [flags]',
    summary: "tell JobsPipe what was wrong or missing, free",
    flags: ["category", "job-id"],
    request(flags, positionals) {
      const ids = all(flags, "job-id");
      const body = {
        category: last(flags, "category") ?? "other",
        message: onlyArgument(positionals, "the message"),
        job_ids: ids.length ? ids : undefined,
      };
      return post("/v1/feedback", compact(body), 0);
    },
  },
};

export const DATA_FLAGS = ["dry-run", "max-credits", "select", "jsonl", "max-chars", "output"];

function preview(request, budget) {
  const { method, path, body, credits } = request;
  const base = compact({ dry_run: true, method, path, body, estimated_max_credits: credits });
  return budget === undefined ? base : { ...base, max_credits: budget, within_budget: credits <= budget };
}

async function readPages(context, request) {
  const { wanted } = request;
  const data = [];
  let charged = 0;
  let body = request.body;
  for (;;) {
    let page;
    try {
      page = await callApi(context, { ...request, body });
    } catch (error) {
      if (!data.length) throw error;
      const metadata = { credits_charged: charged, next_cursor: body.cursor };
      const reason = `stopped after ${data.length} rows: ${error.message}. Continue with --cursor ${body.cursor}`;
      return { result: { data, metadata }, failure: new CliError(EXIT.partial, "PARTIAL_RESULT", reason, error.details) };
    }
    data.push(...page.data);
    charged += page.metadata?.credits_charged ?? 0;
    const cursor = page.metadata?.next_cursor;
    if (!cursor || !page.data.length || data.length >= wanted) {
      return { result: { ...page, data, metadata: { ...page.metadata, credits_charged: charged } } };
    }
    const { offset: _skipped, ...rest } = body;
    body = { ...rest, limit: wanted - data.length, cursor };
  }
}

export async function runData(name, flags, positionals, credential) {
  const request = await DATA_COMMANDS[name].request(flags, positionals);
  const budget = lastInt(flags, "max-credits");
  if (flags["dry-run"]) return print(preview(request, budget), flags);
  if (budget !== undefined && request.credits > budget) {
    throw new CliError(EXIT.limit, "CREDIT_LIMIT", `this could cost up to ${request.credits} credits, over --max-credits ${budget}. Nothing was sent`);
  }
  const context = { flags, token: await credential(), command: name };
  if (request.wanted === undefined) return print(await callApi(context, request), flags);
  const { result, failure } = await readPages(context, request);
  print(result, flags);
  if (failure) throw failure;
}
