import { usage } from "./errors.mjs";

const text = (value, help) => ({ kind: "text", value, help });
const int = (value, help) => ({ kind: "int", value, help });
const toggle = (help) => ({ kind: "toggle", help });

export const FLAGS = {
  title: text("T", "match job titles (repeatable)"),
  "exclude-title": text("T", "exclude job titles (repeatable)"),
  description: text("T", "match description text, e.g. a skill or tech (repeatable)"),
  "exclude-description": text("T", "exclude description text (repeatable)"),
  country: text("CC", "ISO country code, e.g. US (repeatable)"),
  "exclude-country": text("CC", "exclude an ISO country code (repeatable)"),
  location: text("T", "match job city or region, e.g. Seattle or WA (repeatable)"),
  city: text("NAME", "whole city name, e.g. Munich"),
  region: text("CODE", "ISO 3166-2 US state or Canadian province, e.g. US-NY (repeatable)"),
  company: text("NAME", "company name"),
  "company-like": text("NAME", "partial company name (repeatable)"),
  "company-domain": text("DOMAIN", "company website domain (repeatable)"),
  seniority: text("LEVEL", "seniority level, e.g. senior"),
  "employment-type": text("T", "full-time | part-time | contract | temporary | internship"),
  source: text("S", "source platform, e.g. linkedin (repeatable)"),
  "exclude-source": text("S", "exclude a source platform, e.g. indeed (repeatable)"),
  remote: toggle("only remote jobs"),
  "no-remote": toggle("leave out remote jobs"),
  "work-arrangement": text("A", "remote | hybrid | onsite (matches only postings that state one, about 21%. Use --remote for breadth)"),
  hybrid: toggle("shorthand for --work-arrangement hybrid"),
  onsite: toggle("shorthand for --work-arrangement onsite"),
  "on-site": toggle("same as --onsite"),
  "min-salary": int("USD", "only jobs whose posted pay reaches this annual amount"),
  "max-age-days": int("N", "only postings newer than N days"),
  since: text("DATE", "from this day on, YYYY-MM-DD"),
  until: text("DATE", "up to this day, YYYY-MM-DD"),
  limit: int("N", "rows on one page, 25 by default and capped by your plan"),
  offset: int("N", "rows to skip"),
  cursor: text("C", "metadata.next_cursor of the page before"),
  total: toggle("add metadata.total_results"),
  more: toggle("the next page of your last jobs search in this terminal, with no other filter"),
  latest: toggle("allow a search with no filter, newest postings first"),
  "max-results": int("N", "follow the cursor until N rows are read"),
  by: text("DIMENSION", "what to count by, once or twice: country, region, city, metro, seniority, employment_type, work_arrangement, employer_type, source, occupation, industry, visa_sponsorship, skill, posted"),
  interval: text("SIZE", "day | week | month, with --by posted"),
  occupation: text("CODE", "ISCO-08 occupation code, e.g. 2512"),
  "window-days": int("N", "days of postings to read"),
  sections: text("LIST", "comma-separated sections, e.g. header,trends,layoffs"),
  state: text("LIST", "US states, comma-separated, e.g. CA,NY"),
  "min-employees": int("N", "only notices affecting at least N employees"),
  kind: text("K", "layoff | closure | unknown"),
  mode: text("MODE", "auto | html | render (default auto)"),
  category: text("C", "data_quality | missing_data | search_results | tool_usability | pricing | other"),
  "job-id": text("ID", "a posting the report is about (repeatable)"),
  client: text("LIST", "agents to set up, comma-separated, e.g. claude-code,codex"),
  all: toggle("every agent found on this computer"),
  rules: toggle("also tell the agent to prefer JobsPipe for hiring questions"),
  "skip-install": toggle("do not install the jobspipe command"),
  "no-mcp": toggle("install the skill without the MCP server"),
  "no-open": toggle("print the link instead of opening a browser"),
  clear: toggle("remove the saved calls and the last result, then exit"),
  file: text("PATH", "the environment file (default .env)"),
  overwrite: toggle("replace a key that is already there"),
  yes: toggle("apply without asking"),
  "dry-run": toggle("show what would happen and do nothing"),
  "max-credits": int("N", "refuse a call that could cost more than N credits"),
  select: text("FIELDS", "keep these fields of each record, comma-separated"),
  full: toggle("every field, where an agent or a terminal would get the main ones"),
  jsonl: toggle("print one record a line"),
  json: toggle("the whole answer as the API gave it, as in a pipe"),
  "max-chars": int("N", "shorten text fields to N characters"),
  output: text("FILE", "write to a new file instead of stdout"),
  agent: toggle("compact output for coding agents, on by itself inside most of them: the main fields, JSON errors, no prompts"),
  timeout: int("SECONDS", "give up after this long (default 120)"),
  "api-key": text("KEY", "use this key instead of JOBSPIPE_API_KEY"),
  "base-url": text("URL", "override the API host (default https://api.jobspipe.dev)"),
  help: toggle("show this help"),
  version: toggle("print the version"),
};

const LONGEST_TIMEOUT_SECONDS = Math.floor((2 ** 31 - 1) / 1000);
const SHORT = { h: "help", o: "output", y: "yes", V: "version" };

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export function closest(word, choices) {
  const [best] = choices.map((choice) => [distance(word, choice), choice]).sort((a, b) => a[0] - b[0]);
  return best && best[0] <= 2 ? best[1] : undefined;
}

function checkedValue(name, value) {
  const spec = FLAGS[name];
  if (spec.kind === "int" && !/^\d+$/.test(value)) throw usage(`--${name} needs a whole number, not "${value}"`);
  if (name === "timeout" && Number(value) > LONGEST_TIMEOUT_SECONDS) throw usage(`--timeout can be at most ${LONGEST_TIMEOUT_SECONDS} seconds, not "${value}"`);
  if (value.trim() === "") throw usage(`--${name} needs a value`);
  return value;
}

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }
    const [head, ...rest] = token.split("=");
    const inline = rest.length ? rest.join("=") : undefined;
    const name = head.startsWith("--") ? head.slice(2) : SHORT[head.slice(1)];
    const spec = name && Object.hasOwn(FLAGS, name) ? FLAGS[name] : undefined;
    if (!spec) {
      const guess = head.startsWith("--") ? closest(head.slice(2), Object.keys(FLAGS)) : undefined;
      throw usage(`unknown flag ${head}.${guess ? ` Did you mean --${guess}?` : ""} See jobspipe --help`);
    }
    const seen = (flags[name] ||= []);
    if (spec.kind === "toggle") {
      if (inline !== undefined) throw usage(`--${name} takes no value`);
      seen.push(true);
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined || (inline === undefined && value.startsWith("--"))) throw usage(`--${name} needs a value`);
    seen.push(checkedValue(name, value));
  }
  return { positionals, flags };
}

export function all(flags, name) {
  return flags[name] ?? [];
}

export function last(flags, name) {
  return flags[name]?.at(-1);
}

export function lastInt(flags, name) {
  const value = last(flags, name);
  return value === undefined ? undefined : Number(value);
}
