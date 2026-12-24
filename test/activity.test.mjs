import "./isolate.mjs";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertSpendingAllowed, beatPause, clearHistory, currentPause, describeRequest, followHistory, pauseSpending, recordCall, releasePause, resumeSpending,
} from "../lib/activity.mjs";
import { CliError, maybeCharged } from "../lib/errors.mjs";
import { tempHome } from "./helpers.mjs";

const MODULE = new URL("../lib/activity.mjs", import.meta.url).href;
const AGENT_VARIABLES = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CODEX_THREAD_ID", "CODEX_SANDBOX", "GEMINI_CLI", "OPENCODE", "CURSOR_AGENT", "GOOSE_TERMINAL", "CLINE_ACTIVE"];
const saved = { ...process.env };
let dir;

beforeEach(() => {
  for (const name of [...AGENT_VARIABLES, "JOBSPIPE_NO_HISTORY"]) delete process.env[name];
  process.env.XDG_CONFIG_HOME = tempHome();
  dir = join(process.env.XDG_CONFIG_HOME, "jobspipe");
});
afterEach(() => {
  process.env = { ...saved };
});

const logPath = () => join(dir, "activity.jsonl");
const pausePath = () => join(dir, "pause.json");
const files = () => (existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("activity")).sort() : []);
const everything = () => files().map((name) => readFileSync(join(dir, name), "utf8")).join("");
const entries = () => everything().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const isPosix = process.platform !== "win32";

test("a finished call is one private JSON line with only the known fields", () => {
  process.env.CLAUDECODE = "1";
  recordCall({ command: "jobs", summary: "rust, DE", rows: 25, credits: 25, remaining: 900, ms: 412.7, token: "nope", data: ["nope"] });
  const [entry] = entries();
  assert.ok(Math.abs(Date.parse(entry.time) - Date.now()) < 5000);
  delete entry.time;
  assert.deepEqual(entry, { agent: "claude-code", command: "jobs", summary: "rust, DE", rows: 25, credits: 25, remaining: 900, ms: 413 });
  if (isPosix) assert.equal(statSync(logPath()).mode & 0o777, 0o600);
});

test("a log that others can read is made private again", { skip: !isPosix }, () => {
  recordCall({ command: "jobs" });
  chmodSync(logPath(), 0o644);
  recordCall({ command: "jobs" });
  assert.equal(statSync(logPath()).mode & 0o777, 0o600);
});

test("an error is kept as its code, never its message", () => {
  recordCall({ command: "jobs", error: new CliError(4, "CREDITS_EXHAUSTED", "402 for ann@acme.com") });
  recordCall({ command: "jobs", error: "NOT_FOUND" });
  recordCall({ command: "jobs", error: new Error("secret words") });
  assert.deepEqual(entries().map(({ error }) => error), ["CREDITS_EXHAUSTED", "NOT_FOUND", "INTERNAL_ERROR"]);
  assert.doesNotMatch(everything(), /acme|secret/);
});

test("a price the API did not report is kept as an upper limit", () => {
  recordCall({ command: "stack", maxCredits: 5 });
  recordCall({ command: "jobs", credits: 2, maxCredits: 25 });
  recordCall({ command: "stack", maxCredits: 5, error: "TIMEOUT" });
  recordCall({ command: "stack", maxCredits: 5, error: "SPENDING_PAUSED" });
  recordCall({ command: "stack", maxCredits: 5, error: maybeCharged(new CliError(1, "SERVER_ERROR", "x", { status: 504 })) });
  recordCall({ command: "stack", maxCredits: 5, error: new CliError(1, "SERVER_ERROR", "x", { status: 504 }) });
  recordCall({ command: "stack", maxCredits: 5, error: new TypeError("x") });
  assert.deepEqual(entries().map(({ max_credits: max }) => max), [5, undefined, 5, undefined, 5, undefined, 5]);
});

test("keys, tokens, email addresses and feedback never reach the log", () => {
  const key = ["jp", "live", "abcDEF123456"].join("_");
  const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl";
  recordCall({ command: "plan", summary: `jobs for ann.lee+x@acme.co.uk with ${key} or Bearer abc.def and ${token} ok` });
  recordCall({ command: "plan", summary: `${"a ".repeat(75)}${key}` });
  recordCall({ command: "feedback", summary: "my boss is wrong about salary" });
  assert.equal(entries()[0].summary, "jobs for [email] with [secret] or [secret] and [secret] ok");
  assert.doesNotMatch(everything(), /ann|acme|jp_live|abc|eyJ|boss/);
  assert.equal(entries()[2].summary, undefined);
});

test("control characters and very long text are cut before they are stored", () => {
  recordCall({ command: "jobs\n{}", summary: `\x1b[31mred\x1b[0m\x1b]0;title\x07 a\r\nb \u202ec\x9b2J ${"x y ".repeat(5000)}` });
  assert.equal(everything().split("\n").length, 2);
  const [entry] = entries();
  assert.match(entry.summary, /^red a b c/);
  assert.doesNotMatch(entry.summary, /[\u0000-\u001f\u007f-\u009f\u202e]/);
  assert.ok(entry.summary.length <= 160);
});

test("one enormous word does not slow a command down", () => {
  for (const letter of ["a", "a.", "sk-a"]) {
    const start = performance.now();
    recordCall({ command: "plan", summary: letter.repeat(200_000) });
    assert.ok(performance.now() - start < 15, `${letter} took ${performance.now() - start} ms`);
  }
});

test("JOBSPIPE_NO_HISTORY keeps nothing", () => {
  process.env.JOBSPIPE_NO_HISTORY = "1";
  recordCall({ command: "jobs" });
  assert.deepEqual(files(), []);
});

test("a failure to log is silent", () => {
  mkdirSync(logPath(), { recursive: true });
  recordCall({ command: "jobs" });
  process.env.XDG_CONFIG_HOME = join(fileURLToPath(import.meta.url), "nested");
  recordCall({ command: "jobs" });
  recordCall();
});

test("the log is not written through a symlink", { skip: !isPosix }, () => {
  mkdirSync(dir, { recursive: true });
  const target = join(process.env.XDG_CONFIG_HOME, "target");
  writeFileSync(target, "mine");
  symlinkSync(target, logPath());
  recordCall({ command: "jobs" });
  assert.equal(readFileSync(target, "utf8"), "mine");
});

function writer(name, count) {
  const code = `import { recordCall } from ${JSON.stringify(MODULE)};
    for (let i = 0; i < ${count}; i++) recordCall({ command: "jobs", summary: "${name} " + i + " " + "word ".repeat(28), rows: i });`;
  return new Promise((resolve) => {
    spawn(process.execPath, ["--input-type=module", "-e", code], { env: process.env, stdio: "inherit" }).on("close", resolve);
  });
}

test("many processes write at once without losing or mixing lines, across rotations", async () => {
  const names = ["w0", "w1", "w2", "w3", "w4", "w5"];
  const seen = [];
  const follow = followHistory();
  const reader = setInterval(() => seen.push(...follow()), 5);
  const codes = await Promise.all(names.map((name) => writer(name, 400)));
  clearInterval(reader);
  seen.push(...follow());
  assert.deepEqual(codes, names.map(() => 0));
  assert.ok(files().length > 1, "the log rotated");
  const ids = (list) => list.map(({ summary }) => summary.split(" ").slice(0, 2).join(" ")).sort();
  const expected = names.flatMap((name) => Array.from({ length: 400 }, (_, i) => `${name} ${i}`)).sort();
  assert.deepEqual(ids(entries()), expected);
  assert.deepEqual(ids(seen), expected);
});

test("tiny archives from racing rotations do not push out full ones", () => {
  recordCall({ command: "jobs", summary: "first" });
  const filler = `${JSON.stringify({ time: new Date().toISOString(), command: "jobs", summary: "full" })}\n`;
  writeFileSync(join(dir, "activity-1000-1.jsonl"), filler.repeat(3000));
  for (const pid of [2, 3, 4, 5]) writeFileSync(join(dir, `activity-2000-${pid}.jsonl`), filler);
  while (files().length === 6) recordCall({ command: "jobs", summary: "word ".repeat(30) });
  assert.ok(files().includes("activity-1000-1.jsonl"));
  assert.equal(entries().filter(({ summary }) => summary === "full").length, 3004);
});

test("the log stays small", () => {
  for (let i = 0; i < 9000; i += 1) recordCall({ command: "jobs", summary: "word ".repeat(30), rows: i });
  const size = files().reduce((sum, name) => sum + statSync(join(dir, name)).size, 0);
  assert.ok(size < 1.3 * 1024 * 1024, `${size}`);
  assert.equal(entries().at(-1).rows, 8999);
});

test("following skips broken lines and waits for the end of a half-written one", () => {
  recordCall({ command: "jobs" });
  const follow = followHistory();
  assert.equal(follow().length, 1);
  assert.deepEqual(follow(), []);
  const line = JSON.stringify({ time: new Date().toISOString(), command: "co\u001b[2Junt", rows: "7", credits: 5 });
  appendFileSync(logPath(), `not json\nnull\n{"command":"jobs"}\n${line.slice(0, 20)}`);
  assert.deepEqual(follow(), []);
  appendFileSync(logPath(), `${line.slice(20)}\n`);
  const [entry] = follow();
  assert.equal(entry.command, "count");
  assert.equal(entry.rows, undefined);
  assert.equal(entry.credits, 5);
});

test("clearing removes every saved call and following carries on after it", () => {
  for (let i = 0; i < 2500; i += 1) recordCall({ command: "jobs", summary: "word ".repeat(30) });
  const follow = followHistory();
  follow();
  clearHistory();
  assert.equal(everything(), "");
  assert.deepEqual(follow(), []);
  recordCall({ command: "count" });
  assert.deepEqual(follow().map(({ command }) => command), ["count"]);
  clearHistory();
  clearHistory();
});

const SUMMARIES = [
  ["jobs", { body: { job_title_or: ["rust", "go"], job_country_code_or: ["DE"], remote: true, posted_at_max_age_days: 7, limit: 5, cursor: "abc", include_total_results: true } }, "rust or go, DE, remote, last 7 days"],
  ["jobs", { body: { job_title_not: ["intern"], remote: false, min_salary_usd: 150000, posted_at_gte: "2026-12-01", posted_at_lte: "2026-12-09" } }, "not intern, not remote, pay from $150000, since 2026-12-01, until 2026-12-09"],
  ["jobs", { body: { limit: 5 } }, "newest postings"],
  ["count", { body: { job_title_or: ["rust"], group_by: ["country", "skill"], interval: "week" } }, "rust, by country and skill, each week"],
  ["jobs", { body: { funding: { stage: "a" }, company_size_gte: 50 } }, "funding, company size gte 50"],
  ["salary", { body: { title: "nurse", country: "US", window_days: 90 } }, "nurse, US, last 90 days"],
  ["stack", { body: { domain: "stripe.com", mode: "html" } }, "stripe.com, html"],
  ["tech", { body: { company_technology_slug_or: ["snowflake"] } }, "snowflake"],
  ["plan", { body: { query: "senior rust in Berlin" } }, "senior rust in Berlin"],
  ["company", { path: "/v1/jobs/companies/acme%20inc?sections=header" }, "acme inc, header"],
  ["changes", { path: "/v1/jobs/companies/acme/changes?since=2026-12-01" }, "acme, since 2026-12-01"],
  ["layoffs", { path: "/v1/layoffs?state=CA&min_employees=50&limit=5" }, "CA, min employees 50"],
  ["account", { path: "/v1/account" }, ""],
  ["feedback", { path: "/v1/feedback", body: { category: "pricing", message: "private words", job_ids: ["x"] } }, ""],
];
for (const [name, request, expected] of SUMMARIES) {
  test(`a ${name} request reads as "${expected}"`, () => assert.equal(describeRequest(name, request), expected));
}

test("a request that cannot be described gives an empty summary", () => {
  assert.equal(describeRequest("company", { path: "/v1/jobs/companies/%E0%A4%A" }), "");
  assert.equal(describeRequest("jobs", undefined), "");
});

const setBeat = (secondsAgo) => utimesSync(pausePath(), new Date(), new Date(Date.now() - secondsAgo * 1000));

test("a pause stops spending with a message the agent should pass on", () => {
  assertSpendingAllowed();
  pauseSpending();
  assert.throws(assertSpendingAllowed, (error) => {
    assert.ok(error instanceof CliError);
    assert.equal(error.exit, 4);
    assert.equal(error.code, "SPENDING_PAUSED");
    assert.equal(error.details.retryable, false);
    assert.match(error.message, /user paused/i);
    assert.match(error.message, /ask/i);
    assert.match(error.message, /do not retry/i);
    return true;
  });
  if (isPosix) assert.equal(statSync(pausePath()).mode & 0o777, 0o600);
  resumeSpending();
  assertSpendingAllowed();
});

test("a pause outlives a short hiccup", () => {
  pauseSpending();
  setBeat(15);
  assert.throws(assertSpendingAllowed, { code: "SPENDING_PAUSED" });
});

test("a pause whose view is gone expires and is cleaned up", () => {
  pauseSpending();
  setBeat(3600);
  assert.equal(currentPause(), undefined);
  assertSpendingAllowed({ graceMs: 30 });
  assert.equal(existsSync(pausePath()), false);
});

test("a view that wakes from sleep keeps its pause", async () => {
  pauseSpending();
  setBeat(3600);
  const code = `import { utimesSync } from "node:fs"; setTimeout(() => utimesSync(${JSON.stringify(pausePath())}, new Date(), new Date()), 200);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code]);
  const exited = new Promise((resolve) => child.on("close", resolve));
  assert.throws(() => assertSpendingAllowed({ graceMs: 5000 }), { code: "SPENDING_PAUSED" });
  await exited;
});

test("a heartbeat keeps the pause fresh but never brings back a lifted one", () => {
  const mine = pauseSpending();
  setBeat(3600);
  assert.equal(beatPause(mine), true);
  assert.equal(currentPause(), mine);
  resumeSpending();
  assert.equal(beatPause(mine), false);
  assert.equal(existsSync(pausePath()), false);
});

test("closing one view does not lift the pause of another", () => {
  const first = pauseSpending();
  const second = pauseSpending();
  assert.equal(beatPause(first), false);
  releasePause(first);
  assert.equal(currentPause(), second);
  releasePause(second);
  assert.equal(currentPause(), undefined);
});

test("a damaged or unreadable pause file counts as a pause until someone resumes", { skip: !isPosix || process.getuid() === 0 }, () => {
  pauseSpending();
  chmodSync(pausePath(), 0);
  assert.ok(currentPause());
  assert.throws(assertSpendingAllowed, { code: "SPENDING_PAUSED" });
  chmodSync(pausePath(), 0o600);
  writeFileSync(pausePath(), "{half");
  assert.ok(currentPause());
  assert.throws(assertSpendingAllowed, { code: "SPENDING_PAUSED" });
  setBeat(15);
  assert.throws(assertSpendingAllowed, { code: "SPENDING_PAUSED" });
  setBeat(3600);
  assert.ok(currentPause());
  assert.throws(() => assertSpendingAllowed({ graceMs: 30 }), { code: "SPENDING_PAUSED" });
  resumeSpending();
  assertSpendingAllowed();
});

test("a view repairs its own damaged pause, and lifts it on closing", () => {
  const mine = pauseSpending();
  writeFileSync(pausePath(), "");
  assert.equal(beatPause(mine), true);
  assert.equal(currentPause(), mine);
  writeFileSync(pausePath(), "{half");
  releasePause(mine);
  assert.equal(currentPause(), undefined);
});

test("clearing does not follow a symlink, for the log or the saved result", { skip: !isPosix }, () => {
  mkdirSync(dir, { recursive: true });
  const target = join(process.env.XDG_CONFIG_HOME, "target");
  writeFileSync(target, "mine");
  for (const name of ["activity.jsonl", "activity-1-1.jsonl", "last-result.json"]) symlinkSync(target, join(dir, name));
  clearHistory();
  assert.equal(readFileSync(target, "utf8"), "mine");
});
