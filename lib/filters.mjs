import { fstatSync } from "node:fs";
import { all, last, lastInt } from "./args.mjs";
import { countryCode } from "./country.mjs";
import { usage } from "./errors.mjs";

export const LIST_FILTERS = {
  title: "job_title_or",
  "exclude-title": "job_title_not",
  description: "description_or",
  "exclude-description": "description_not",
  country: "job_country_code_or",
  "exclude-country": "job_country_code_not",
  location: "job_location_or",
  city: "city_or",
  region: "region_or",
  company: "company_name_or",
  "company-like": "company_name_partial_match_or",
  "company-domain": "company_domain_or",
  seniority: "job_seniority_or",
  "employment-type": "employment_type_or",
  source: "source_or",
  "exclude-source": "source_not",
  "work-arrangement": "work_arrangement_or",
};

const COUNTRY_FLAGS = ["country", "exclude-country"];
const ARRANGEMENTS = new Set(["remote", "hybrid", "onsite"]);

export const FILTER_FLAGS = [
  ...Object.keys(LIST_FILTERS),
  "remote", "no-remote", "hybrid", "onsite", "on-site", "min-salary", "max-age-days", "since", "until",
];

const NOT_NARROWING = new Set([
  "limit", "offset", "page", "cursor", "order_by", "group_by", "interval", "order",
  "include_total_results", "include_technologies", "include_unknown", "include_unknown_size",
  "include_unlabeled_employment_type", "include_unlabeled_seniority",
]);

function normalizeArrangement(value) {
  const compact = value.toLowerCase().replace(/[^a-z]/g, "");
  return ARRANGEMENTS.has(compact) ? compact : value;
}

function setDefined(target, entries) {
  for (const [key, value] of Object.entries(entries)) if (value !== undefined) target[key] = value;
  return target;
}

export function buildFilters(flags) {
  const filters = {};
  for (const [flag, field] of Object.entries(LIST_FILTERS)) {
    let list = all(flags, flag);
    if (COUNTRY_FLAGS.includes(flag)) list = list.map((value) => countryCode(value, `--${flag}`));
    if (flag === "work-arrangement") list = list.map(normalizeArrangement);
    if (list.length) filters[field] = list;
  }
  if (flags.remote) filters.remote = true;
  if (flags["no-remote"]) filters.remote = false;
  const arrangements = [...(filters.work_arrangement_or ?? [])];
  if (flags.hybrid) arrangements.push("hybrid");
  if (flags.onsite || flags["on-site"]) arrangements.push("onsite");
  if (arrangements.length) filters.work_arrangement_or = [...new Set(arrangements)];
  return setDefined(filters, {
    min_salary_usd: lastInt(flags, "min-salary"),
    posted_at_max_age_days: lastInt(flags, "max-age-days"),
    posted_at_gte: last(flags, "since"),
    posted_at_lte: last(flags, "until"),
    limit: lastInt(flags, "limit"),
    offset: lastInt(flags, "offset"),
    cursor: last(flags, "cursor"),
    include_total_results: flags.total ? true : undefined,
  });
}

export function narrows(filters) {
  return Object.entries(filters).some(([key, value]) => {
    if (NOT_NARROWING.has(key) || value === null || value === "") return false;
    return !(Array.isArray(value) && value.length === 0);
  });
}

function parseFilterJson(source) {
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw usage(`could not parse the JSON filter: ${source.slice(0, 80)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw usage(`the filter must be a JSON object, like '{"job_title_or":["data engineer"]}'`);
  }
  for (const field of COUNTRY_FLAGS.map((flag) => LIST_FILTERS[flag])) {
    if (Array.isArray(parsed[field])) for (const value of parsed[field]) countryCode(value, field);
  }
  return parsed;
}

const PEEK_MS = 100;
const FIRST_BYTE_MS = 10_000;

function stdinCarriesData() {
  try {
    const stat = fstatSync(0);
    return stat.isFIFO() || stat.isFile() || stat.isSocket();
  } catch {
    return false;
  }
}

export function readStdin(firstByteMs) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const finish = () => {
      clearTimeout(timer);
      process.stdin.destroy();
      resolve(Buffer.concat(chunks).toString("utf8").trim());
    };
    const timer = firstByteMs === undefined ? undefined : setTimeout(finish, firstByteMs);
    process.stdin.on("data", (chunk) => {
      clearTimeout(timer);
      chunks.push(chunk);
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", reject);
  });
}

export async function readFilters(flags, positionals) {
  const fromFlags = buildFilters(flags);
  const [arg, extra] = positionals;
  if (extra !== undefined) throw usage(`unexpected argument "${extra}"`);
  if (arg === "-") return { ...fromFlags, ...parseFilterJson(await readStdin()) };
  if (arg !== undefined) {
    if (!/^\s*[[{]/.test(arg)) throw usage(`unexpected argument "${arg}". Filter with flags such as --title "${arg}", or pass a JSON object`);
    return { ...fromFlags, ...parseFilterJson(arg) };
  }
  if (!stdinCarriesData()) return fromFlags;
  const hasFilter = narrows(fromFlags);
  const piped = await readStdin(hasFilter ? PEEK_MS : FIRST_BYTE_MS);
  if (!piped) return fromFlags;
  if (hasFilter) throw usage("got piped input as well as filter flags. Pass - to merge the piped JSON with the flags");
  return { ...fromFlags, ...parseFilterJson(piped) };
}
