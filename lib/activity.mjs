import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CliError, EXIT, mayHaveBeenCharged } from "./errors.mjs";
import { atomicWrite, configDir } from "./files.mjs";

const LOG = "activity.jsonl";
const ARCHIVE = /^activity-\d+-\d+\.jsonl$/;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_ARCHIVE_BYTES = 3 * MAX_FILE_BYTES + 16 * 1024;
const REMEMBERED_FILES = 16;
const MAX_INPUT = 4000;
const MAX_SUMMARY = 160;
const MAX_NAME = 32;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

const PAUSE = "pause.json";
const UNREADABLE_PAUSE = "unreadable";
export const PAUSE_BEAT_MS = 2000;
export const PAUSE_LEASE_MS = 20_000;
const WAKE_GRACE_MS = 2500;
const RECHECK_MS = 50;

const AGENT_MARKERS = {
  codex: ["CODEX_THREAD_ID", "CODEX_SANDBOX"],
  "gemini-cli": ["GEMINI_CLI"],
  opencode: ["OPENCODE"],
  cursor: ["CURSOR_AGENT"],
  goose: ["GOOSE_TERMINAL"],
  cline: ["CLINE_ACTIVE"],
  "claude-code": ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"],
};

const inConfig = (name) => join(configDir(), name);

function isSet(name) {
  return !["", "0", "false", "no", "off"].includes((process.env[name] ?? "").trim().toLowerCase());
}

export const historyIsOff = () => isSet("JOBSPIPE_NO_HISTORY");

function detectAgent() {
  return Object.keys(AGENT_MARKERS).find((name) => AGENT_MARKERS[name].some(isSet));
}

const ESCAPE_SEQUENCE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

export function cleanText(value) {
  return String(value).slice(0, MAX_INPUT).replace(ESCAPE_SEQUENCE, "").replace(/[\t\r\n]+/g, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();
}

const SECRETS = [
  /\bBearer\s+\S+/gi,
  /\bjp_(?:live|test)_\S*/gi,
  /(?<![\w-])(?:sk|pk|rk|gh[a-z]|xox[a-z])[_-](?=[\w-]*\d)[\w-]{6,}/gi,
  /(?<![\w.-])(?=[\w.-]*[A-Za-z])(?=[\w.-]*\d)[\w.-]{32,}/g,
];
const EMAIL = /(?<![^\s@"'<>,;:()])[^\s@"'<>,;:()]+@[^\s@"'<>,;:()]+/g;

function withoutSecrets(text) {
  return SECRETS.reduce((kept, pattern) => kept.replace(pattern, "[secret]"), text.replace(EMAIL, "[email]"));
}

function shortened(text, max) {
  const letters = [...text];
  return letters.length <= max ? text : `${letters.slice(0, max - 1).join("").trimEnd()}…`;
}

export const holdsSecret = (text) => SECRETS.some((pattern) => text.search(pattern) !== -1);
export const masked = (text) => withoutSecrets(cleanText(text));

function safeText(value, max) {
  if (value === undefined || value === null) return undefined;
  return shortened(withoutSecrets(cleanText(value)), max) || undefined;
}

const safeNumber = (value) => (Number.isFinite(value) ? value : undefined);

function errorCode(error) {
  if (!error) return undefined;
  const code = typeof error === "string" ? error : error.code;
  return /^[A-Z][A-Z0-9_]{1,39}$/.test(code ?? "") ? code : "INTERNAL_ERROR";
}

function normalized(entry) {
  return {
    time: entry.time,
    agent: safeText(entry.agent, MAX_NAME),
    command: safeText(entry.command, MAX_NAME),
    summary: entry.command === "feedback" ? undefined : safeText(entry.summary, MAX_SUMMARY),
    rows: safeNumber(entry.rows),
    credits: safeNumber(entry.credits),
    max_credits: safeNumber(entry.max_credits),
    remaining: safeNumber(entry.remaining),
    ms: safeNumber(entry.ms),
    error: errorCode(entry.error),
  };
}

function unreportedPrice({ credits, maxCredits, lostCredits, error }) {
  if (lostCredits) return lostCredits;
  const isUnclear = !error || mayHaveBeenCharged(error);
  return Number.isFinite(credits) || !isUnclear || !maxCredits ? undefined : maxCredits;
}

function openForAppend(path) {
  const flags = constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | NO_FOLLOW;
  try {
    return openSync(path, flags, 0o600);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    mkdirSync(configDir(), { recursive: true, mode: 0o700 });
    return openSync(path, flags, 0o600);
  }
}

function appendLine(line) {
  const file = openForAppend(inConfig(LOG));
  try {
    writeSync(file, Buffer.from(line));
    const { mode, size } = fstatSync(file);
    if (process.platform !== "win32" && mode & 0o077) fchmodSync(file, 0o600);
    return size;
  } finally {
    closeSync(file);
  }
}

function archives() {
  return readdirSync(configDir()).filter((name) => ARCHIVE.test(name)).sort();
}

function sizeOf(name) {
  return statSync(inConfig(name), { throwIfNoEntry: false })?.size ?? 0;
}

function pruneArchives() {
  let total = 0;
  for (const name of archives().reverse()) {
    total += sizeOf(name);
    if (total > MAX_ARCHIVE_BYTES) rmSync(inConfig(name), { force: true });
  }
}

function rotate() {
  if (sizeOf(LOG) <= MAX_FILE_BYTES) return;
  renameSync(inConfig(LOG), inConfig(`activity-${Date.now()}-${process.pid}.jsonl`));
  pruneArchives();
}

export function recordCall(call) {
  if (historyIsOff()) return;
  try {
    const { ms, agent = detectAgent() } = call;
    const entry = normalized({ ...call, agent, ms: Math.round(ms), max_credits: unreportedPrice(call), time: new Date().toISOString() });
    if (entry.command && appendLine(`${JSON.stringify(entry)}\n`) > MAX_FILE_BYTES) rotate();
  } catch {
    return;
  }
}

export const lastResultPath = () => inConfig("last-result.json");

function emptyLog() {
  const path = inConfig(LOG);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return;
  const file = openSync(path, constants.O_WRONLY | NO_FOLLOW);
  try {
    ftruncateSync(file);
  } finally {
    closeSync(file);
  }
}

export function clearHistory() {
  try {
    for (const name of archives()) rmSync(inConfig(name), { force: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  rmSync(lastResultPath(), { force: true });
  emptyLog();
}

function parseEntry(line) {
  try {
    const entry = JSON.parse(line);
    if (Number.isNaN(Date.parse(entry.time)) || typeof entry.command !== "string") return [];
    return [normalized({ ...entry, time: new Date(entry.time).toISOString() })];
  } catch {
    return [];
  }
}

function readFrom(file, start, length) {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const count = readSync(file, buffer, filled, length - filled, start + filled);
    if (!count) break;
    filled += count;
  }
  return buffer.subarray(0, filled);
}

function newLines(path, offsets) {
  let file;
  try {
    file = openSync(path, constants.O_RDONLY | NO_FOLLOW);
  } catch {
    return [];
  }
  try {
    const { ino, size: bigSize } = fstatSync(file, { bigint: true });
    const size = Number(bigSize);
    const known = offsets.get(ino) ?? 0;
    const start = size < known ? 0 : known;
    const bytes = size > start ? readFrom(file, start, size - start) : Buffer.alloc(0);
    const end = bytes.lastIndexOf(10) + 1;
    offsets.delete(ino);
    offsets.set(ino, start + end);
    return bytes.toString("utf8", 0, end).split("\n").filter(Boolean);
  } catch {
    return [];
  } finally {
    closeSync(file);
  }
}

export function followHistory() {
  const offsets = new Map();
  return () => {
    let names;
    try {
      names = [...archives(), LOG];
    } catch {
      return [];
    }
    const lines = names.flatMap((name) => newLines(inConfig(name), offsets));
    for (const ino of [...offsets.keys()].slice(0, -REMEMBERED_FILES)) offsets.delete(ino);
    return lines.flatMap(parseEntry);
  };
}

const UNSPOKEN = /^(limit|offset|page|cursor|order|order_by|include_.*|message|job_ids|category)$/;
const PHRASES = {
  posted_at_max_age_days: (days) => `last ${days} day${Number(days) === 1 ? "" : "s"}`,
  window_days: (days) => `last ${days} day${Number(days) === 1 ? "" : "s"}`,
  min_salary_usd: (amount) => `pay from $${amount}`,
  posted_at_gte: (day) => `since ${day}`,
  posted_at_lte: (day) => `until ${day}`,
  notice_date_gte: (day) => `since ${day}`,
  notice_date_lte: (day) => `until ${day}`,
  since: (day) => `since ${day}`,
  group_by: (names) => `by ${[names].flat().join(" and ")}`,
  interval: (size) => `each ${size}`,
};

const isPlain = (value) => ["string", "number"].includes(typeof value);

function phrase(key, value) {
  if (UNSPOKEN.test(key) || value === null || value === undefined) return [];
  if (PHRASES[key] && [value].flat().every(isPlain)) return [PHRASES[key](value)];
  const label = key.replace(/_(or|not)$/, "").replaceAll("_", " ");
  if (typeof value === "boolean") return [value ? label : `not ${label}`];
  const values = [value].flat();
  if (!values.length) return [];
  if (!values.every(isPlain)) return [label];
  const text = values.join(" or ");
  const spoken = values.every((item) => /^\d+$/.test(item)) ? `${label} ${text}` : text;
  return [key.endsWith("_not") ? `not ${spoken}` : spoken];
}

export function describeRequest(name, request) {
  try {
    const url = new URL(request.path ?? "/", "http://localhost");
    const company = /\/companies\/([^/]+)/.exec(url.pathname)?.[1];
    const subject = company && company !== "search" ? [decodeURIComponent(company)] : [];
    const filters = [...url.searchParams, ...Object.entries(request.body ?? {})].flatMap(([key, value]) => phrase(key, value));
    const words = [...subject, ...filters];
    return words.length || !["jobs", "companies"].includes(name) ? words.join(", ") : "newest postings";
  } catch {
    return "";
  }
}

function pauseId() {
  try {
    const { id } = JSON.parse(readFileSync(inConfig(PAUSE), "utf8"));
    return typeof id === "string" && id ? id : UNREADABLE_PAUSE;
  } catch {
    return UNREADABLE_PAUSE;
  }
}

function readPause() {
  try {
    const file = statSync(inConfig(PAUSE));
    if (!file.isFile()) return undefined;
    const id = pauseId();
    return { id, isFresh: id === UNREADABLE_PAUSE || Math.abs(Date.now() - file.mtimeMs) < PAUSE_LEASE_MS };
  } catch {
    return undefined;
  }
}

export function currentPause() {
  const pause = readPause();
  return pause?.isFresh ? pause.id : undefined;
}

function writePause(id) {
  atomicWrite(inConfig(PAUSE), `${JSON.stringify({ id })}\n`);
}

export function pauseSpending() {
  const id = randomBytes(8).toString("hex");
  writePause(id);
  return id;
}

export function resumeSpending() {
  rmSync(inConfig(PAUSE), { force: true });
}

export function beatPause(id) {
  const pause = readPause();
  if (pause?.id !== id && pause?.id !== UNREADABLE_PAUSE) return false;
  try {
    if (pause.id === UNREADABLE_PAUSE) writePause(id);
    const now = new Date();
    utimesSync(inConfig(PAUSE), now, now);
    return true;
  } catch {
    return false;
  }
}

export function releasePause(id) {
  if ([id, UNREADABLE_PAUSE].includes(readPause()?.id)) resumeSpending();
}

export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export async function waitOutStalePause(graceMs = WAKE_GRACE_MS) {
  const deadline = Date.now() + graceMs;
  while (readPause()?.isFresh === false && Date.now() < deadline) await sleep(RECHECK_MS);
}

function pauseAfterGrace(graceMs) {
  const deadline = Date.now() + graceMs;
  let pause = readPause();
  while (pause && !pause.isFresh && Date.now() < deadline) {
    sleepSync(RECHECK_MS);
    pause = readPause();
  }
  return pause;
}

function forgetPause() {
  try {
    resumeSpending();
  } catch {
    return;
  }
}

export function assertSpendingAllowed({ graceMs = WAKE_GRACE_MS } = {}) {
  const pause = pauseAfterGrace(graceMs);
  if (!pause) return;
  if (!pause.isFresh) return forgetPause();
  throw new CliError(
    EXIT.limit,
    "SPENDING_PAUSED",
    "the user paused spending in jobspipe live, so nothing was sent and nothing was charged. Do not retry. Ask the user whether to go on. They can press p in a jobspipe live window to resume. Free commands still work",
    { retryable: false },
  );
}
