import { all, last, lastInt } from "./args.mjs";
import { recorded } from "./calls.mjs";
import { callApi, callingAgent } from "./client.mjs";
import { countryCode } from "./country.mjs";
import { CliError, EXIT, MAYBE_CHARGED, mayHaveBeenCharged, usage } from "./errors.mjs";
import { FILTER_FLAGS, narrows, readFilters } from "./filters.mjs";
import { linksOf } from "./answers.mjs";
import { outputMode } from "./mode.mjs";
import { printAnswer, printPreview } from "./output.mjs";
import { FREE, addCosts, costOf, upTo, withCost } from "./cost.mjs";
import { rememberRows, searchToContinue } from "./session.mjs";
import { filterCommand, flagCommand } from "./shell.mjs";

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

const FOR_AGENTS = "--more continues the search a person ran in a terminal, so an agent cannot use it. Run the command with --cursor from next in your last answer, or repeat your search with --cursor and its metadata.next_cursor";

function withFlags(command, flags) {
  const extra = flagCommand("", [], flags)?.replace(/^jobspipe +/, "");
  return command && extra ? `${command} ${extra}` : command;
}

function otherShell(search, flags) {
  const command = withFlags(filterCommand("jobs", search), Object.fromEntries(["max-results", "max-credits"].filter((name) => flags[name]).map((name) => [name, flags[name]])));
  const message = `the last search ran in another shell, so --more could read on from the wrong one. Nothing was sent. ${command ? "To continue that search, run" : "Run the search again"}`;
  return new CliError(EXIT.usage, "OTHER_SHELL", message, {}, command ? [command] : []);
}

function continuedSearch(flags, positionals) {
  if (flags.agent || callingAgent()) throw usage(FOR_AGENTS);
  const stray = Object.keys(flags).find((flag) => FILTER_FLAGS.includes(flag) || ["offset", "cursor", "latest"].includes(flag));
  if (stray || positionals.length) {
    throw usage(`--more continues the last search as it was, so leave out ${stray ? `--${stray}` : `"${positionals[0]}"`} or start a new search`);
  }
  const { search: { limit, ...saved }, isFromHere } = searchToContinue();
  const search = compact({ ...saved, limit: lastInt(flags, "limit") ?? limit });
  if (!isFromHere) throw otherShell(search, flags);
  return search;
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
    flags: [...FILTER_FLAGS, ...PAGING, "max-results", "more", "latest"],
    async request(flags, positionals) {
      const filters = flags.more ? continuedSearch(flags, positionals) : await narrowedFilters(flags, positionals);
      const wanted = lastInt(flags, "max-results");
      if (wanted !== undefined) filters.limit = Math.min(filters.limit ?? wanted, wanted);
      const perJob = filters.include_technologies ? 2 : 1;
      return { ...post("/v1/jobs/search", filters, (wanted ?? filters.limit ?? DEFAULT_PAGE) * perJob), wanted, perJob, isMore: Boolean(flags.more) };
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

export const DATA_FLAGS = ["dry-run", "max-credits", "select", "full", "jsonl", "max-chars", "output"];

function preview(request, budget) {
  const { method, path, body, credits } = request;
  const base = compact({ dry_run: true, method, path, body, estimated_max_credits: credits });
  return budget === undefined ? base : { ...base, max_credits: budget, within_budget: credits <= budget };
}

const PAUSED = "the user paused spending in jobspipe live, so the next page was not sent. Do not retry. Ask the user whether to go on";

function stoppedEarly({ data, cost, body }, { credits, perJob }, error) {
  const { limit: missing, ...search } = body;
  const command = withFlags(filterCommand("jobs", search), { "max-results": [missing] });
  const reason = error.code === "SPENDING_PAUSED" ? PAUSED : error.message;
  const message = `stopped after ${data.length} rows, which cost ${upTo(cost, String)} credits: ${reason}. ${command ? `For the ${missing} rows still missing, continue with ${command}` : "Run the search again for the rest"}`;
  const lost = { known: undefined, unknown: mayHaveBeenCharged(error) ? missing * perJob : 0 };
  const isInterrupted = error.code === "INTERRUPTED";
  return {
    result: { data, metadata: withCost({ credits_charged: 0, next_cursor: body.cursor }, cost) },
    failure: new CliError(isInterrupted ? error.exit : EXIT.partial, isInterrupted ? error.code : "PARTIAL_RESULT", message, error.details),
    known: cost.known,
    lostCredits: addCosts(cost, lost, credits).unknown,
    rest: { body, command },
  };
}

function checkedPage(page) {
  if (Array.isArray(page?.data)) return page;
  throw new CliError(EXIT.runtime, "INVALID_RESPONSE", `the next page had no list of jobs. ${MAYBE_CHARGED}`);
}

async function readPages(context, request, progress) {
  const { wanted, perJob, credits } = request;
  for (;;) {
    let page;
    try {
      page = await callApi(context, { ...request, body: progress.body });
      if (progress.data.length) checkedPage(page);
    } catch (error) {
      if (!progress.data.length) throw error;
      return stoppedEarly(progress, request, error);
    }
    if (!Array.isArray(page?.data)) return { result: page };
    progress.data.push(...page.data);
    progress.cost = addCosts(progress.cost, costOf(page, (progress.body.limit ?? wanted) * perJob), credits);
    const { data, cost, body } = progress;
    const cursor = page.metadata?.next_cursor;
    if (!cursor || !page.data.length || data.length >= wanted) {
      return { result: { ...page, data, metadata: withCost(page.metadata, cost) }, known: cost.known, lostCredits: cost.unknown };
    }
    const { offset: _skipped, ...rest } = body;
    progress.body = { ...rest, limit: wanted - data.length, cursor };
  }
}

function linksIn(name, result) {
  try {
    return linksOf(name, result);
  } catch {
    return undefined;
  }
}

function remember(name, { body, isMore, rest }, result) {
  const links = linksIn(name, result);
  if (!links) return {};
  const cursor = result?.metadata?.next_cursor;
  const { offset: _offset, cursor: _cursor, ...search } = rest?.body ?? body ?? {};
  return rememberRows(name, links, { nextSearch: cursor ? { ...search, cursor } : null, isMore });
}

function placeDidNotMove({ body }, result) {
  const cursor = result?.metadata?.next_cursor;
  const command = cursor && filterCommand("jobs", { ...body, cursor });
  return `jobspipe: only a page shown in the terminal moves --more on, so the next --more reads the same page again.${command ? ` For the page after it, run ${command}` : ""}\n`;
}

export async function runData(name, flags, positionals, credential) {
  const asked = await DATA_COMMANDS[name].request(flags, positionals);
  const budget = lastInt(flags, "max-credits");
  if (flags["dry-run"]) return printPreview(preview(asked, budget), flags);
  if (budget !== undefined && asked.credits > budget) {
    throw new CliError(EXIT.limit, "CREDIT_LIMIT", `this could cost up to ${asked.credits} credits, over --max-credits ${budget}. Nothing was sent`);
  }
  const context = { flags, token: await credential(), command: name };
  const isForPerson = outputMode(flags) === "human";
  const show = ({ result, rest }, emit) => {
    const request = { ...asked, rest };
    printAnswer(name, { result, request, flags, positionals, ...(isForPerson ? remember(name, request, result) : {}) }, emit);
  };
  const progress = { data: [], cost: FREE, body: asked.body };
  const stopEarly = (stopped) => (progress.data.length ? stoppedEarly(progress, asked, stopped(progress.body.limit * asked.perJob)) : undefined);
  const outcome = await recorded(
    context,
    asked,
    async () => (asked.wanted === undefined ? { result: await callApi(context, asked) } : readPages(context, asked, progress)),
    { stopEarly, show },
  );
  show(outcome);
  if (asked.isMore && !isForPerson) process.stderr.write(placeDidNotMove({ body: asked.body }, outcome.result));
  if (outcome.failure) throw outcome.failure;
}
