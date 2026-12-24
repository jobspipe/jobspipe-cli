import "./isolate.mjs";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { assertSpendingAllowed, clearHistory, currentPause, pauseSpending, recordCall, resumeSpending } from "../lib/activity.mjs";
import { addCalls, cellWidth, fit, liveCommand, newView, openLive, renderLive } from "../lib/live.mjs";
import { tempHome } from "./helpers.mjs";

const NOW = new Date(2026, 11, 24, 14, 30, 0).getTime();
const SIZE = { cols: 100, rows: 30, now: NOW, frame: 999, color: false, trueColor: false };
const plain = (line) => line.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
const at = (secondsAgo) => new Date(NOW - secondsAgo * 1000).toISOString();
const CALL = { time: at(60), agent: "claude-code", command: "jobs", summary: "rust, DE, remote", rows: 25, credits: 25, remaining: 51170, ms: 300 };
const viewOf = (calls, options) => addCalls(newView(NOW - 600_000), calls, options);
const draw = (view, size = {}) => renderLive(view, { ...SIZE, ...size });
const text = (view, size) => draw(view, size).map(plain).join("\n");

const saved = { ...process.env };
const opened = [];
beforeEach(() => {
  for (const name of ["JOBSPIPE_NO_HISTORY", "NO_COLOR", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete process.env[name];
  process.env.TERM = "xterm-256color";
  process.env.XDG_CONFIG_HOME = tempHome();
});
afterEach(() => {
  for (const { stdin } of opened.splice(0)) stdin.emit("end");
  process.env = { ...saved };
});

test("the header adds up calls, failures, rows and credits", () => {
  const screen = text(viewOf([CALL, { ...CALL, credits: 5, rows: 1000, remaining: 51165 }, { ...CALL, rows: undefined, credits: undefined, remaining: undefined, error: "NOT_FOUND" }]));
  assert.match(screen, /3 calls, 1 failed/);
  assert.match(screen, /1,025 rows/);
  assert.match(screen, /30 credits spent/);
  assert.match(screen, /51,165 credits left/);
  assert.match(screen, /since 14:20/i);
});

test("a price the API did not report is shown as a limit, not as zero", () => {
  const screen = text(viewOf([CALL, { ...CALL, command: "stack", credits: undefined, max_credits: 5 }]));
  assert.match(screen, /25 credits spent, plus up to 5 not reported/);
  assert.match(screen, /stack .* up to 5$/m);
});

test("each call shows time, agent, command, filters, rows and credits, newest first", () => {
  const lines = draw(viewOf([CALL, { ...CALL, time: at(5), command: "count", summary: "by country", rows: 1, credits: 1 }])).map(plain);
  const newest = lines.findIndex((line) => /count/.test(line) && /by country/.test(line));
  const older = lines.findIndex((line) => /14:29 +Claude Code +jobs +rust, DE, remote +25 +25$/.test(line));
  assert.ok(newest > 0 && newest < older);
  assert.match(lines[newest - 1], /Time +Agent +Command +Filters +Rows +Credits$/);
  assert.match(lines[newest], /by country +1 +1$/);
});

test("a call with no known agent came from the terminal", () => {
  assert.match(text(viewOf([{ ...CALL, agent: undefined }])), /Terminal +jobs/);
  assert.match(text(viewOf([{ ...CALL, agent: "newbot" }])), /newbot +jobs/);
});

test("errors are marked without relying on colour, and red with colour", () => {
  const failed = viewOf([{ ...CALL, rows: undefined, credits: undefined, error: "CREDITS_EXHAUSTED" }]);
  assert.match(text(failed), /rust, DE, remote +✗ CREDITS_EXHAUSTED/);
  assert.match(draw(failed, { color: true }).join("\n"), /\x1b\[38;5;\d+m[^\x1b]*CREDITS_EXHAUSTED/);
});

test("a new call is highlighted for a moment, also without colour", () => {
  const fresh = viewOf([CALL], { seenAt: NOW - 500 });
  const rowOf = (view, size) => draw(view, size).find((line) => plain(line).includes("rust, DE"));
  assert.match(rowOf(fresh), /^▶/);
  assert.doesNotMatch(rowOf(viewOf([CALL])), /▶/);
  assert.match(rowOf(fresh, { color: true }), /\x1b\[48;/);
  assert.doesNotMatch(rowOf(fresh, { color: true, now: NOW + 10_000 }), /\x1b\[48;/);
});

test("the sparkline has one bar a minute and scales to the dearest one", () => {
  const screen = text(viewOf([{ ...CALL, time: at(5), credits: 80 }, { ...CALL, time: at(65), credits: 10 }]));
  assert.match(screen, /·▁█/);
  assert.match(screen, /credits a minute, last 30 min, most 80/i);
  assert.doesNotMatch(text(viewOf([CALL]), { now: NOW + 3_600_000 }), /█/);
});

test("the empty view says what to try and what it cannot see", () => {
  const screen = text(newView(NOW)).replace(/\s+/g, " ");
  assert.match(screen, /jobspipe count --by country --title rust/);
  assert.match(screen, /jobspipe command on this computer/);
  assert.match(screen, /hosted MCP server/);
  assert.match(text(newView(NOW), { cols: 60, rows: 20 }).replace(/\s+/g, " "), /hosted MCP server do not show here/);
  process.env.JOBSPIPE_NO_HISTORY = "1";
  assert.match(text(newView(NOW)), /JOBSPIPE_NO_HISTORY/);
});

test("a pause is impossible to miss and says how it ends", () => {
  const mine = text({ ...viewOf([CALL]), pause: "mine" }).replace(/\s+/g, " ");
  assert.match(mine, /SPENDING PAUSED/);
  assert.match(mine, /p resume/);
  assert.match(mine, /closing this window/i);
  assert.match(text({ ...viewOf([CALL]), pause: "other" }), /another window/i);
  assert.match(text(viewOf([CALL])), /p pause spending +c clear +q quit/);
});

const rowsWithCalls = (lines, view) => lines.some((line) => (view.calls ? /jobs /.test(`${plain(line)} `) && /Claude/.test(line) : /No calls yet/.test(line)));

for (const color of [true, false]) {
  test(`every size fits the window ${color ? "with" : "without"} colour`, () => {
    const calls = Array.from({ length: 60 }, (_, i) => ({ ...CALL, summary: `職種 エンジニア 🚀 ${"long words ".repeat(i % 14)}`, error: i % 7 ? undefined : "SPENDING_PAUSED" }));
    for (const pause of [undefined, "mine", "other"]) {
      for (const view of [newView(NOW), viewOf(calls, { seenAt: NOW })]) {
        for (const cols of [1, 10, 24, 30, 40, 60, 71, 72, 79, 80, 81, 120, 220]) {
          for (const rows of [1, 2, 3, 6, 10, 17, 18, 21, 22, 24, 50]) {
            const lines = draw({ ...view, pause, notice: "Something happened" }, { cols, rows, color });
            if (rows >= 3 && cols >= 40) assert.ok(rowsWithCalls(lines, view), `no feed in ${cols}x${rows}`);
            assert.ok(lines.length <= rows, `${lines.length} lines in ${cols}x${rows}`);
            for (const line of lines) assert.ok(cellWidth(plain(line)) <= cols, `${cols}x${rows}: ${JSON.stringify(line)}`);
          }
        }
      }
    }
  });
}

test("a narrow window still shows agent, command, filters, rows and credits", () => {
  const screen = text(viewOf([CALL]), { cols: 50, rows: 20 });
  for (const part of ["Claude Code", "jobs", "rust, DE, remote", "25 rows", "25 credits"]) assert.ok(screen.includes(part), part);
});

test("the logo shows only with colour and enough room", () => {
  const view = viewOf([CALL]);
  assert.match(draw(view, { color: true, cols: 80, rows: 24 }).join(""), /▀/);
  assert.doesNotMatch(draw(view, { color: true, cols: 79, rows: 24 }).join(""), /▀/);
  assert.doesNotMatch(draw(view, { color: false }).join(""), /▀/);
});

test("without colour not one colour code is sent", () => {
  const view = { ...viewOf([CALL, { ...CALL, error: "NOT_FOUND" }], { seenAt: NOW }), pause: "mine" };
  assert.doesNotMatch(draw(view).join(""), /\x1b/);
});

test("fit measures wide characters and never splits one", () => {
  assert.equal(fit("ab", 4), "ab  ");
  assert.equal(fit("abcdef", 4), "abc…");
  assert.equal(cellWidth("日本"), 4);
  assert.equal(cellWidth(fit("日本語", 4)), 4);
  assert.equal(fit("x", 0), "");
});

test("the view keeps a bounded number of calls but counts them all", () => {
  let view = newView(NOW);
  for (let i = 0; i < 30; i += 1) view = addCalls(view, Array.from({ length: 100 }, () => CALL));
  assert.equal(view.calls, 3000);
  assert.ok(view.events.length <= 500);
});

function fakeTerminal({ columns = 100, rows = 30 } = {}) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode: (on) => stdin.raw.push(on) });
  const out = Object.assign(new PassThrough(), { isTTY: true, columns, rows });
  let written = "";
  out.on("data", (chunk) => (written += chunk));
  opened.push({ stdin });
  return { stdin, out, written: () => written };
}

async function until(check) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail(`never happened: ${check}`);
}

const RESTORED = /\x1b\[\?7h.*\x1b\[\?25h.*\x1b\[\?1049l/s;

test("the view follows new calls, then q restores the terminal", async () => {
  const terminal = fakeTerminal();
  recordCall({ command: "salary", summary: "nurse", credits: 3 });
  const closed = openLive(terminal);
  await until(() => terminal.written().includes("nurse"));
  recordCall({ command: "jobs", summary: "welder", rows: 2, credits: 2 });
  await until(() => terminal.written().includes("welder"));
  assert.match(terminal.written(), /\x1b\[\?1049h/);
  terminal.stdin.write("q");
  assert.equal(await closed, 0);
  assert.match(terminal.written(), RESTORED);
  assert.deepEqual(terminal.stdin.raw, [true, false]);
  assert.equal(process.listenerCount("SIGTERM"), 0);
});

test("each highlight ends on its own time while newer calls keep theirs", async () => {
  const terminal = fakeTerminal({ columns: 79 });
  const closed = openLive(terminal);
  recordCall({ command: "jobs", summary: "older" });
  await until(() => terminal.written().includes("older"));
  await sleep(1200);
  recordCall({ command: "jobs", summary: "newer" });
  await until(() => terminal.written().includes("newer"));
  const lastDrawing = (word) => terminal.written().split(/\x1b\[\d+;1H/).filter((line) => line.includes(word)).at(-1);
  await until(() => !lastDrawing("older").includes("▶"));
  assert.match(lastDrawing("newer"), /▶/);
  terminal.stdin.write("q");
  await closed;
});

test("p pauses and resumes, and closing the view lifts its pause", async () => {
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  terminal.stdin.write("p");
  await until(() => currentPause());
  assert.throws(assertSpendingAllowed, { code: "SPENDING_PAUSED" });
  await until(() => terminal.written().includes("SPENDING PAUSED"));
  terminal.stdin.write("p");
  await until(() => !currentPause());
  terminal.stdin.write("p");
  await until(() => currentPause());
  terminal.stdin.write("\x03");
  assert.equal(await closed, 130);
  assert.equal(currentPause(), undefined);
  assert.match(terminal.written().split("\x1b[?1049l").at(-1), /no longer paused/);
});

test("a second window sees the pause and can lift it, and the first one says so", async () => {
  const terminal = fakeTerminal();
  const other = pauseSpending();
  const closed = openLive(terminal);
  await until(() => terminal.written().includes("another window"));
  terminal.stdin.write("p");
  await until(() => currentPause() !== other);
  assert.equal(currentPause(), undefined);
  terminal.stdin.write("p");
  await until(() => currentPause());
  resumeSpending();
  await until(() => terminal.written().includes("lifted outside this window"));
  terminal.stdin.write("q");
  await closed;
});

test("a pause that cannot be saved is reported, not pretended", async () => {
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  mkdirSync(join(process.env.XDG_CONFIG_HOME, "jobspipe", "pause.json", "x"), { recursive: true });
  terminal.stdin.write("p");
  await until(() => /could not change the pause/i.test(terminal.written()));
  assert.doesNotMatch(terminal.written(), /SPENDING PAUSED/);
  terminal.stdin.write("q");
  await closed;
});

test("c clears the view and its totals but not the saved log", async () => {
  const terminal = fakeTerminal();
  recordCall({ command: "jobs", summary: "welder", credits: 4 });
  const closed = openLive(terminal);
  await until(() => terminal.written().includes("welder"));
  terminal.stdin.write("c");
  await until(() => /0 calls/.test(terminal.written()));
  terminal.stdin.write("q");
  await closed;
  const again = fakeTerminal();
  const reopened = openLive(again);
  await until(() => again.written().includes("welder"));
  again.stdin.write("q");
  await reopened;
});

test("a resize redraws the whole window at the new size", async () => {
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  await until(() => terminal.written().includes("JobsPipe live"));
  const before = terminal.written().length;
  Object.assign(terminal.out, { columns: 40, rows: 10 });
  terminal.out.emit("resize");
  await until(() => terminal.written().slice(before).includes("JobsPipe live"));
  assert.match(terminal.written().slice(before), /\x1b\[2J/);
  terminal.stdin.write("q");
  await closed;
});

test("an error while drawing restores the terminal and is passed on", async () => {
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  Object.defineProperty(terminal.out, "columns", { get: () => { throw new Error("boom"); } });
  terminal.out.emit("resize");
  await assert.rejects(closed, /boom/);
  assert.match(terminal.written(), RESTORED);
});

function runLive(flags, { env = {}, positionals = [], until: isDone = () => false } = {}) {
  const code = `import { liveCommand } from ${JSON.stringify(new URL("../lib/live.mjs", import.meta.url).href)};
    try { await liveCommand.run(${JSON.stringify(flags)}, ${JSON.stringify(positionals)}); }
    catch (error) { console.error(error.message); process.exitCode = error.exit ?? 1; }`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, ...env } });
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    if (isDone(stdout)) child.stdout.destroy();
  });
  child.stdin.end();
  return new Promise((resolve) => child.on("close", (exit) => resolve({ code: exit, stdout, stderr })));
}

test("without a terminal it refuses and points at --json", async () => {
  const { code, stdout, stderr } = await runLive({});
  assert.equal(code, 2);
  assert.equal(stdout, "");
  assert.match(stderr, /needs a terminal/);
  assert.match(stderr, /--json/);
});

test("extra words are refused", async () => {
  assert.equal((await runLive({ json: [true] }, { positionals: ["now"] })).code, 2);
});

test("--json streams recent and new calls as JSON lines and ends when the reader leaves", async () => {
  recordCall({ command: "jobs", summary: "first", rows: 1 });
  const running = runLive({ json: [true] }, { until: (output) => output.includes("third") });
  const writer = setInterval(() => recordCall({ command: "jobs", summary: "second" }), 100);
  await sleep(500);
  clearInterval(writer);
  const more = setInterval(() => recordCall({ command: "jobs", summary: "third" }), 100);
  const { code, stdout } = await running;
  clearInterval(more);
  assert.equal(code, 0);
  const calls = stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(calls[0].summary, "first");
  assert.equal(calls[0].rows, 1);
});

test("--clear removes the saved calls", async () => {
  recordCall({ command: "jobs", summary: "welder" });
  const { code, stdout } = await runLive({ clear: [true] });
  assert.equal(code, 0);
  assert.match(stdout, /removed/i);
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  await until(() => terminal.written().includes("0 calls"));
  terminal.stdin.write("q");
  await closed;
  assert.doesNotMatch(terminal.written(), /welder/);
  clearHistory();
});

test("the help says what the view cannot see", () => {
  assert.match(liveCommand.usage, /^live/);
  assert.match(liveCommand.summary, /this computer/);
  assert.match(liveCommand.details, /hosted MCP server/);
  assert.ok(liveCommand.flags.includes("clear"));
});

test("a pause that is damaged while the window is open is written again", async () => {
  const terminal = fakeTerminal();
  const closed = openLive(terminal);
  terminal.stdin.write("p");
  await until(() => currentPause());
  const mine = currentPause();
  const path = join(process.env.XDG_CONFIG_HOME, "jobspipe", "pause.json");
  writeFileSync(path, "{half");
  await until(() => readFileSync(path, "utf8").includes(mine));
  assert.doesNotMatch(terminal.written(), /lifted outside/);
  terminal.stdin.write("p");
  await until(() => !currentPause());
  terminal.stdin.write("q");
  await closed;
});
