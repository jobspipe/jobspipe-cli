import { closeSync, existsSync, openSync, rmSync, writeFileSync } from "node:fs";
import { last, lastInt } from "./args.mjs";
import { answerFor } from "./answers.mjs";
import { CliError, EXIT, formatError, usage } from "./errors.mjs";
import { isMissing, pick } from "./format.mjs";
import { colorAllowed, outputMode } from "./mode.mjs";
import { hasTrueColor } from "./screen.mjs";
import { cleanText, displayWidth, escapeHidden, palette, withoutHidden, wrapText } from "./table.mjs";
import { selectedFields } from "./values.mjs";
import { recordBlocks, selectedTable, tableOf } from "./views.mjs";

const AGENT_MAX_CHARS = 4000;
const DEFAULT_COLUMNS = 80;
const INDENT = "  ";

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

function shape(result, flags) {
  const fields = selectedFields(flags);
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

const reasonOf = (error) => error.code ?? error.message;

function assertWritable(file) {
  try {
    closeSync(openSync(file, "wx"));
    rmSync(file);
  } catch (error) {
    throw usage(`cannot write ${file} (${reasonOf(error)}). Nothing was sent. Choose a folder that exists and that you can write to`);
  }
}

export function checkOutput(flags) {
  const file = last(flags, "output");
  if (file && existsSync(file)) throw usage(`${file} already exists. Choose a new file name`);
  if (file) assertWritable(file);
}

const toStdout = (text) => process.stdout.write(text);

function saveOrShow(file, text, flags, emit) {
  try {
    writeFileSync(file, text, { flag: "wx" });
  } catch (error) {
    emit(text);
    const failure = new CliError(EXIT.runtime, "OUTPUT_FAILED", `could not write ${file} (${reasonOf(error)}), so the answer is on stdout`, { retryable: false });
    process.stderr.write(formatError(failure, Boolean(flags.agent)));
    process.exitCode = failure.exit;
  }
}

export function print(result, flags, emit = toStdout) {
  const text = render(result, flags);
  const file = last(flags, "output");
  if (file) saveOrShow(file, text, flags, emit);
  else emit(text);
}

const oneLine = (value) => escapeHidden(withoutHidden(JSON.stringify(value)));

export function agentText({ summary, data = [], hints = [], next = [], metadata }) {
  const rows = data.length ? `[\n${data.map(oneLine).join(",\n")}\n]` : "[]";
  const rest = [
    ...(hints.length ? [`"hints":${oneLine(hints)}`] : []),
    `"next":${oneLine(next)}`,
    ...(metadata && Object.keys(metadata).length ? [`"metadata":${oneLine(metadata)}`] : []),
  ];
  return `{"summary":${oneLine(summary)},"data":${rows}${rest.map((part) => `,${part}`).join("")}}\n`;
}

export function screenOf(stream = process.stdout, env = process.env) {
  return { width: stream.columns || DEFAULT_COLUMNS, paint: palette(colorAllowed(env), hasTrueColor(env)) };
}

export function nextLines(commands, { width, paint }) {
  if (!commands.length) return [];
  const label = "Next  ";
  const joined = commands.join("   ");
  const lines = displayWidth(label + joined) <= width ? [joined] : commands;
  return lines.map((line, i) => `${i ? " ".repeat(label.length) : paint.dim(label)}${paint.purple(line)}`);
}

function bodyLines({ view, context, data, fields }, flags, screen) {
  const records = data.map((record) => shorten(record, lastInt(flags, "max-chars") ?? Infinity));
  if (fields.length) return view.isObject ? recordBlocks(records, 1, screen) : selectedTable(records, fields, context.first, screen);
  if (flags.full) return recordBlocks(records.map((record) => Object.fromEntries(Object.entries(record).filter(([, value]) => !isMissing(value)))), context.first, screen);
  return view.page ? view.page(context, screen) : tableOf(view, context, screen);
}

export function humanText(answer, { flags, width, paint }) {
  const screen = { width: Math.max(10, width - INDENT.length), paint };
  const isPage = answer.view.page && !answer.isMiss;
  const closing = isPage ? answer.readableCost : answer.readableSummary;
  const body = answer.isMiss ? [] : bodyLines(answer, flags, screen);
  const lines = [
    ...(body.length ? [...body, ""] : []),
    ...(closing ? wrapText(closing, screen.width) : []),
    ...answer.hints.flatMap((hint) => wrapText(`${hint}.`, screen.width)),
    ...nextLines(answer.next.filter((command) => !body.includes(command)), screen),
  ];
  return `\n${lines.map((line) => (line ? INDENT + line : "")).join("\n").trimEnd()}\n\n`;
}

function previewText({ method, path, estimated_max_credits: credits, within_budget: isWithin, max_credits: budget }) {
  const limit = isWithin === false ? `, over --max-credits ${budget}` : "";
  return `Would send ${method} ${cleanText(path)}, at most ${credits} credits${limit}. Nothing was sent.\n`;
}

export function printPreview(preview, flags) {
  const mode = outputMode(flags);
  if (mode === "json") return print(preview, flags);
  process.stdout.write(mode === "human" ? previewText(preview) : `${JSON.stringify(preview)}\n`);
}

function answerText(name, details, mode) {
  const { flags } = details;
  const answer = answerFor(name, details);
  if (mode === "human") return humanText(answer, { flags, ...screenOf() });
  const max = lastInt(flags, "max-chars") ?? AGENT_MAX_CHARS;
  const data = answer.isTrimmed && !flags["max-chars"] ? answer.data : answer.data.map((record) => shorten(record, max));
  return agentText({ ...answer, data });
}

export function printAsSent(result, { emit = toStdout, stderr = process.stderr } = {}) {
  emit(`${oneLine(result)}\n`);
  stderr.write("jobspipe: this answer has a shape this version does not know, so it is printed as the API sent it\n");
}

export function printAnswer(name, details, emit = toStdout) {
  const mode = outputMode(details.flags);
  if (mode === "json") return print(details.result, details.flags, emit);
  let text;
  try {
    text = answerText(name, details, mode);
  } catch {
    return printAsSent(details.result, { emit });
  }
  emit(text);
}
