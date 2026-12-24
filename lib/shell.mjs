import { FLAGS } from "./args.mjs";
import { LIST_FILTERS } from "./filters.mjs";
import { isPlainText } from "./table.mjs";

const VALUE_FILTERS = {
  "min-salary": "min_salary_usd", "max-age-days": "posted_at_max_age_days", since: "posted_at_gte", until: "posted_at_lte",
  limit: "limit", offset: "offset", cursor: "cursor", interval: "interval",
};
const PRINTING_FLAGS = ["agent", "json", "jsonl", "output", "select", "full", "max-chars", "api-key", "base-url", "timeout", "dry-run"];

export function quote(value) {
  const text = String(value);
  if (/^[\w.,:@%+/-][\w.,:@%+=/-]*$/.test(text)) return text;
  if (!/["$`\\!]/.test(text)) return `"${text}"`;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

const flagWith = (name, value) => (String(value).startsWith("-") ? `--${name}=${quote(value)}` : `--${name} ${quote(value)}`);

function line(parts) {
  const command = ["jobspipe", ...parts].join(" ");
  return isPlainText(command) ? command : undefined;
}

export function filterCommand(command, request) {
  const body = Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined));
  const known = new Set([...Object.values(LIST_FILTERS), ...Object.values(VALUE_FILTERS), "remote", "group_by", "include_total_results"]);
  const isFlagShaped = Object.entries(body).every(([field, value]) => known.has(field) && (!Object.values(LIST_FILTERS).includes(field) || Array.isArray(value)));
  if (!isFlagShaped) {
    const { group_by: by = [], ...filters } = body;
    return line([command, ...by.map((name) => flagWith("by", name)), quote(JSON.stringify(filters))]);
  }
  const parts = Object.entries(LIST_FILTERS).flatMap(([flag, field]) => (body[field] ?? []).map((value) => flagWith(flag, value)));
  if (body.remote !== undefined) parts.push(body.remote ? "--remote" : "--no-remote");
  parts.push(...(body.group_by ?? []).map((name) => flagWith("by", name)));
  for (const [flag, field] of Object.entries(VALUE_FILTERS)) if (body[field] !== undefined) parts.push(flagWith(flag, body[field]));
  if (body.include_total_results) parts.push("--total");
  return line([command, ...parts]);
}

export function flagCommand(command, positionals, flags) {
  const parts = Object.entries(flags)
    .filter(([name]) => !PRINTING_FLAGS.includes(name))
    .flatMap(([name, values]) => values.map((value) => (FLAGS[name].kind === "toggle" ? `--${name}` : flagWith(name, value))));
  return line([command, ...positionals.map(quote), ...parts]);
}
