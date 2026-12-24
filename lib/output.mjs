import { existsSync, writeFileSync } from "node:fs";
import { all, last, lastInt } from "./args.mjs";
import { usage } from "./errors.mjs";

const AGENT_MAX_CHARS = 4000;

function shorten(record, max) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return record;
  const cut = [];
  const entries = Object.entries(record).map(([key, value]) => {
    if (typeof value !== "string" || value.length <= max || /^https?:/.test(value)) return [key, value];
    cut.push(key);
    return [key, `${value.slice(0, max)}…`];
  });
  return cut.length ? { ...Object.fromEntries(entries), truncated_fields: cut } : record;
}

function pick(record, fields) {
  return Object.fromEntries(fields.filter((field) => field in record).map((field) => [field, record[field]]));
}

function shape(result, flags) {
  const fields = all(flags, "select").flatMap((list) => list.split(",")).map((field) => field.trim()).filter(Boolean);
  const max = lastInt(flags, "max-chars") ?? (flags.agent ? AGENT_MAX_CHARS : undefined);
  const each = (record) => {
    const picked = fields.length ? pick(record, fields) : record;
    return max === undefined ? picked : shorten(picked, max);
  };
  return Array.isArray(result?.data) ? { ...result, data: result.data.map(each) } : each(result);
}

export function render(result, flags) {
  const shaped = shape(result, flags);
  if (flags.jsonl) {
    const records = Array.isArray(shaped?.data) ? shaped.data : [shaped];
    return records.map((record) => `${JSON.stringify(record)}\n`).join("");
  }
  return `${JSON.stringify(shaped, null, flags.agent ? undefined : 2)}\n`;
}

export function checkOutput(flags) {
  const file = last(flags, "output");
  if (file && existsSync(file)) throw usage(`${file} already exists. Choose a new file name`);
}

export function print(result, flags) {
  const text = render(result, flags);
  const file = last(flags, "output");
  if (file) writeFileSync(file, text, { flag: "wx" });
  else process.stdout.write(text);
}
