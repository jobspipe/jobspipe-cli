import { emitKeypressEvents } from "node:readline";
import { PAUSE_BEAT_MS, beatPause, clearHistory, currentPause, followHistory, historyIsOff, pauseSpending, releasePause, resumeSpending } from "./activity.mjs";
import { EXIT, usage } from "./errors.mjs";
import { INTRO_FRAMES, LOGO_WIDTH, SWEEP_FRAMES, logoRows } from "./logo.mjs";
import { hasTrueColor } from "./screen.mjs";

const POLL_MS = 250;
const FRAME_MS = 45;
const MINUTE_MS = 60_000;
const RECENT_MS = 60 * MINUTE_MS;
const SPARK_MINUTES = 30;
const HIGHLIGHT_MS = 2000;
const KEPT_EVENTS = 500;
const REST_FRAME = INTRO_FRAMES + SWEEP_FRAMES;
const LOGO_COLS = 80;
const LOGO_ROWS = 22;
const ROOMY_ROWS = 18;
const MAX_WARNING_LINES = 4;
const TINY_ROWS = 6;
const TABLE_COLS = 72;
const WRAP_COLS = 30;
const COLUMNS = { time: 5, agent: 11, command: 9, rows: 6, credits: 7 };
const LEVELS = "▁▂▃▄▅▆▇█";
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const ENTER = "\x1b[?1049h\x1b[?7l\x1b[?25l\x1b[2J";
const LEAVE = "\x1b[0m\x1b[?2026l\x1b[?7h\x1b[?25h\x1b[?1049l";
const AGENT_LABELS = {
  codex: "Codex", "gemini-cli": "Gemini CLI", opencode: "OpenCode", cursor: "Cursor", goose: "Goose", cline: "Cline", "claude-code": "Claude Code",
};

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;
const ZERO_WIDTH = /[\p{Mn}\p{Me}]/u;

function letterWidth(letter) {
  if (letter < "\u0300") return 1;
  if (ZERO_WIDTH.test(letter)) return 0;
  return WIDE.test(letter) ? 2 : 1;
}

export const cellWidth = (text) => [...text].reduce((sum, letter) => sum + letterWidth(letter), 0);

function clip(text, width) {
  if (width <= 0) return "";
  if (cellWidth(text) <= width) return text;
  let kept = "";
  let left = width - 1;
  for (const letter of text) {
    left -= letterWidth(letter);
    if (left < 0) break;
    kept += letter;
  }
  return `${kept}…`;
}

export function fit(text, width) {
  const kept = clip(text, width);
  return kept + " ".repeat(Math.max(0, width - cellWidth(kept)));
}

const fitRight = (text, width) => " ".repeat(Math.max(0, width - cellWidth(text))) + clip(text, width);

function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (cellWidth(joined) <= width || !lines.at(-1)) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

function styles({ color, trueColor }) {
  const paint = (code) => (text) => (color && text ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    plain: (text) => text,
    bold: paint("1"),
    dim: paint("2"),
    purple: paint(trueColor ? "38;2;139;71;235" : "38;5;99"),
    green: paint("38;5;35"),
    amber: paint("1;38;5;172"),
    red: paint("38;5;160"),
    fresh: paint(`${trueColor ? "48;2;139;71;235" : "48;5;99"};1;38;5;231`),
  };
}

function joinParts(parts, width) {
  let left = width;
  return parts.map(([text, paint]) => {
    const kept = clip(text, left);
    left -= cellWidth(kept);
    return paint(kept);
  }).join("");
}

export function newView(since) {
  return { since, events: [], calls: 0, failed: 0, rows: 0, credits: 0, unreported: 0, remaining: undefined, spent: new Map(), pause: undefined, notice: undefined };
}

const minuteOf = (time) => Math.floor(time / MINUTE_MS);

function addCall(view, call, seenAt) {
  const time = Date.parse(call.time);
  const minute = minuteOf(time);
  view.spent.set(minute, (view.spent.get(minute) ?? 0) + (call.credits ?? 0));
  view.calls += 1;
  view.failed += call.error ? 1 : 0;
  view.rows += call.rows ?? 0;
  view.credits += call.credits ?? 0;
  view.unreported += call.max_credits ?? 0;
  view.remaining = call.remaining ?? view.remaining;
  view.since = Math.min(view.since, time);
  view.events.push({ ...call, at: time, seenAt });
}

export function addCalls(view, calls, { seenAt } = {}) {
  const next = { ...view, events: [...view.events], spent: new Map(view.spent) };
  for (const call of calls) addCall(next, call, seenAt);
  next.events = next.events.slice(-KEPT_EVENTS);
  const oldest = Math.max(0, ...next.spent.keys()) - SPARK_MINUTES;
  for (const minute of next.spent.keys()) if (minute < oldest) next.spent.delete(minute);
  return next;
}

const number = (value) => value.toLocaleString("en-US");
const plural = (value, word) => `${number(value)} ${word}${value === 1 ? "" : "s"}`;

function clock(time) {
  const date = new Date(time);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

const isFresh = (event, now) => event.seenAt !== undefined && now - event.seenAt < HIGHLIGHT_MS;
const callsText = (view) => `${plural(view.calls, "call")}${view.failed ? `, ${view.failed} failed` : ""}`;
const spentText = (view) => `${plural(view.credits, "credit")} spent${view.unreported ? `, plus up to ${number(view.unreported)} not reported` : ""}`;
const leftText = (view) => (view.remaining === undefined ? "" : `${plural(view.remaining, "credit")} left`);

function sparkline(view, now, width) {
  const minutes = Math.min(SPARK_MINUTES, width);
  const last = minuteOf(now);
  const amounts = Array.from({ length: minutes }, (_, i) => view.spent.get(last - minutes + 1 + i) ?? 0);
  const most = Math.max(...amounts, 0);
  const bars = amounts.map((amount) => (amount ? LEVELS[Math.max(0, Math.ceil((amount / most) * LEVELS.length) - 1)] : "·")).join("");
  return { bars, label: `Credits a minute, last ${minutes} min${most ? `, most ${number(most)}` : ""}` };
}

function titleParts(view, style) {
  const status = view.pause ? ["  ‖ spending paused", style.amber] : ["  ● watching", style.green];
  return [["JobsPipe live", style.bold], status];
}

function headerLines(view, style, { rows, now }, width) {
  const line = (...parts) => joinParts(parts, width);
  const title = line(...titleParts(view, style));
  const counts = line([callsText(view), style.bold], [`   ${plural(view.rows, "row")}   since ${clock(view.since)}`, style.plain]);
  const spent = line([spentText(view), style.bold]);
  if (rows < TINY_ROWS) return [];
  if (rows < ROOMY_ROWS) return [title, line([`${callsText(view)}, ${spentText(view)}`, style.plain])];
  const { bars, label } = sparkline(view, now, width);
  return [
    title,
    line(["jobspipe command calls on this computer", style.dim]),
    "",
    counts,
    spent,
    line([leftText(view), style.plain]),
    "",
    line([bars, style.purple]),
    line([label, style.dim]),
  ];
}

function besideLogo(panel, { frame, trueColor }) {
  const art = ["", ...logoRows(frame, trueColor)];
  const blank = " ".repeat(LOGO_WIDTH);
  const lines = ["", ...panel];
  return art.map((row, i) => `  ${row || blank}  ${lines[i] ?? ""}`);
}

const hasLogo = ({ cols, rows, color }) => color && cols >= LOGO_COLS && rows >= LOGO_ROWS;

function header(view, style, size) {
  const panelWidth = size.cols - LOGO_WIDTH - 5;
  if (hasLogo(size)) return [...besideLogo(headerLines(view, style, size, panelWidth), size), ""];
  const lines = headerLines(view, style, size, size.cols);
  return size.rows >= ROOMY_ROWS ? [...lines, ""] : lines;
}

const PAUSED_HERE = "SPENDING PAUSED. Paid calls stop here. Closing this window resumes them.";
const PAUSED_ELSEWHERE = "SPENDING PAUSED from another window.";

function footer(view, style, { cols, rows }) {
  const keys = [["p", view.pause ? " resume  " : " pause spending  "], ["c", " clear  "], ["q", " quit"]];
  const keyLine = joinParts(keys.flatMap(([key, action]) => [[key, style.bold], [action, style.dim]]), cols);
  const warnings = [view.pause && (view.pause === "mine" ? PAUSED_HERE : PAUSED_ELSEWHERE), view.notice].filter(Boolean);
  const lines = warnings.flatMap((warning) => (rows >= ROOMY_ROWS && cols >= WRAP_COLS ? wrap(warning, cols) : [warning])).slice(0, MAX_WARNING_LINES).map((line) => style.amber(clip(line, cols)));
  if (rows < TINY_ROWS) return [lines[0] ?? keyLine];
  return rows >= ROOMY_ROWS ? ["", ...lines, keyLine] : [...lines, keyLine];
}

function emptyLines(style, width) {
  const paragraph = (text, paint) => wrap(text, width).map((line) => paint(clip(line, width)));
  return [
    ...(historyIsOff() ? [...paragraph("JOBSPIPE_NO_HISTORY is set in this window. Calls made with it set are not recorded and will not show here.", style.amber), ""] : []),
    ...paragraph("No calls yet. Ask your agent something like:", style.bold),
    ...paragraph("“Which companies in Berlin are hiring Rust engineers?”", style.purple),
    "",
    ...paragraph("This shows calls made with the jobspipe command on this computer. Calls an agent makes through the hosted MCP server do not show here.", style.dim),
    "",
    ...paragraph("Or run this in another terminal:", style.bold),
    ...paragraph("jobspipe count --by country --title rust", style.purple),
  ];
}

const agentLabel = (agent) => (agent ? AGENT_LABELS[agent] ?? agent : "Terminal");
const priceText = ({ credits, max_credits: max }) => (credits === undefined ? (max ? `up to ${number(max)}` : "") : number(credits));
const errorText = ({ error }) => (error ? `✗ ${error}` : "");

function marker(event, now) {
  if (isFresh(event, now)) return "▶ ";
  return event.error ? "✗ " : "  ";
}

function tableRow(event, style, { cols, now }) {
  const room = cols - 2 - Object.values(COLUMNS).reduce((sum, width) => sum + width + 2, 0);
  const problem = clip(errorText(event), room);
  const filters = fit(event.summary ?? "", room - (problem ? cellWidth(problem) + 2 : 0));
  const parts = [
    [marker(event, now), style.red],
    [`${fit(clock(event.at), COLUMNS.time)}  `, style.dim],
    [`${fit(agentLabel(event.agent), COLUMNS.agent)}  `, style.plain],
    [`${fit(event.command, COLUMNS.command)}  `, style.purple],
    [filters, style.plain],
    [problem ? `  ${problem}` : "", style.red],
    [`  ${fitRight(event.rows === undefined ? "" : number(event.rows), COLUMNS.rows)}`, style.plain],
    [`  ${fitRight(priceText(event), COLUMNS.credits)}`, style.plain],
  ];
  return [finished(parts, style, isFresh(event, now), cols)];
}

function finished(parts, style, fresh, cols) {
  return fresh ? style.fresh(fit(parts.map(([text]) => text).join(""), cols)) : joinParts(parts, cols);
}

function stackedRow(event, style, { cols, now }) {
  const fresh = isFresh(event, now);
  const price = priceText(event);
  const amounts = [
    event.rows === undefined ? "" : plural(event.rows, "row"),
    price && `${price} credit${price === "1" ? "" : "s"}`,
  ].filter(Boolean).join(", ");
  const result = clip([errorText(event), amounts].filter(Boolean).join(", "), cols - 2);
  const first = [
    [marker(event, now), style.red],
    [`${clock(event.at)}  `, style.dim],
    [`${agentLabel(event.agent)}  `, style.plain],
    [event.command, style.purple],
  ];
  const second = [[`  ${fit(event.summary ?? "", cols - 4 - cellWidth(result))}  `, style.plain], [result, event.error ? style.red : style.plain]];
  return [finished(first, style, fresh, cols), finished(second, style, fresh, cols)];
}

function headingRow(style, cols) {
  const left = `  ${fit("Time", COLUMNS.time)}  ${fit("Agent", COLUMNS.agent)}  ${fit("Command", COLUMNS.command)}  Filters`;
  const right = `${fitRight("Rows", COLUMNS.rows)}  ${fitRight("Credits", COLUMNS.credits)}`;
  return style.dim(`${fit(left, cols - cellWidth(right))}${right}`);
}

function feed(view, style, size, room) {
  if (room <= 0) return [];
  if (!view.events.length) return emptyLines(style, size.cols);
  const isTable = size.cols >= TABLE_COLS;
  const headings = isTable && size.rows >= ROOMY_ROWS ? [headingRow(style, size.cols)] : [];
  const drawRow = isTable ? tableRow : stackedRow;
  const newest = view.events.slice(-room).reverse();
  return [...headings, ...newest.flatMap((event) => drawRow(event, style, size))];
}

export function renderLive(view, size) {
  const style = styles(size);
  const top = header(view, style, size);
  const bottom = footer(view, style, size).slice(-size.rows);
  const room = size.rows - top.length - bottom.length;
  const middle = feed(view, style, size, room).slice(0, Math.max(0, room));
  const blanks = Array.from({ length: Math.max(0, room - middle.length) }, () => "");
  return [...top, ...middle, ...blanks, ...bottom];
}

function recentCalls(read, now) {
  return read().filter(({ time }) => now - Date.parse(time) < RECENT_MS);
}

function goodbye(view, liftedPause) {
  const totals = `${callsText(view)}, ${spentText(view)}.`;
  return `JobsPipe live closed. ${totals}${liftedPause ? " Spending is no longer paused." : ""}\n`;
}

export function openLive({ stdin = process.stdin, out = process.stdout } = {}) {
  const color = !process.env.NO_COLOR;
  const trueColor = hasTrueColor(process.env);
  const read = followHistory();
  const opened = Date.now();
  let view = addCalls(newView(opened), recentCalls(read, opened));
  let myPause;
  let lastBeat = 0;
  let frame = 0;
  let shown = [];
  let shownStamp;
  let isDirty = true;
  let timer;
  let isOpen = true;
  let settle;
  const closed = new Promise((resolve, reject) => (settle = { resolve, reject }));

  const size = () => ({ cols: out.columns || LOGO_COLS, rows: out.rows || LOGO_ROWS, now: Date.now(), frame, color, trueColor });
  const isAnimating = () => frame < REST_FRAME && hasLogo(size());

  const draw = () => {
    const current = size();
    const stamp = `${minuteOf(current.now)} ${view.events.filter((event) => isFresh(event, current.now)).length} ${frame}`;
    if (!isDirty && stamp === shownStamp) return;
    const lines = renderLive(view, current);
    const changes = lines.map((line, i) => (line === shown[i] ? "" : `\x1b[${i + 1};1H\x1b[0m\x1b[K${line}`)).join("");
    if (changes) out.write(`\x1b[?2026h${changes}\x1b[?2026l`);
    shown = lines;
    shownStamp = stamp;
    isDirty = false;
  };

  const change = (part) => {
    view = { ...view, ...part };
    isDirty = true;
  };

  const followPause = () => {
    if (myPause && (Date.now() - lastBeat >= PAUSE_BEAT_MS || currentPause() !== myPause)) {
      beatPause(myPause);
      lastBeat = Date.now();
    }
    const id = currentPause();
    if (myPause && id !== myPause) {
      myPause = undefined;
      change({ notice: "The pause was lifted outside this window. Press p to pause again." });
    }
    const pause = id && (id === myPause ? "mine" : "other");
    if (pause !== view.pause) change({ pause });
  };

  const togglePause = () => {
    try {
      if (currentPause()) {
        resumeSpending();
        myPause = undefined;
      } else {
        myPause = pauseSpending();
        lastBeat = Date.now();
      }
    } catch (error) {
      change({ notice: `Could not change the pause (${error.code ?? error.message}). Spending may go on.` });
    }
  };

  const restore = () => {
    if (!isOpen) return;
    isOpen = false;
    clearTimeout(timer);
    stdin.off("keypress", onKey);
    stdin.off("end", hangUp);
    out.off("resize", onResize);
    process.off("exit", restore);
    for (const [signal, handler] of handlers) process.off(signal, handler);
    try {
      if (myPause) releasePause(myPause);
    } finally {
      out.write(LEAVE);
      stdin.setRawMode(false);
      stdin.pause();
    }
  };

  const finish = (code, error) => {
    if (!isOpen) return;
    const liftedPause = Boolean(myPause);
    try {
      restore();
      if (!error) out.write(goodbye(view, liftedPause));
    } catch (problem) {
      error ??= problem;
    }
    if (error) settle.reject(error);
    else settle.resolve(code);
  };

  const guarded = (action) => (...args) => {
    if (!isOpen) return;
    try {
      action(...args);
    } catch (error) {
      finish(EXIT.runtime, error);
    }
  };

  const tick = guarded(() => {
    const calls = read();
    if (calls.length) {
      view = addCalls(view, calls, { seenAt: Date.now() });
      isDirty = true;
    }
    followPause();
    if (isAnimating()) frame += 1;
    draw();
    timer = setTimeout(tick, isAnimating() ? FRAME_MS : POLL_MS);
  });

  const onKey = guarded((_text, { name, ctrl }) => {
    if (ctrl) return name === "c" ? finish(EXIT.interrupted) : undefined;
    if (name === "q") return finish(EXIT.ok);
    if (view.notice) change({ notice: undefined });
    if (name === "p") togglePause();
    if (name === "c") change({ ...newView(Date.now()), remaining: view.remaining, pause: view.pause });
    followPause();
    draw();
  });

  const onResize = guarded(() => {
    out.write("\x1b[0m\x1b[2J");
    shown = [];
    isDirty = true;
    draw();
  });

  const hangUp = () => finish(SIGNALS.SIGHUP);
  const handlers = Object.entries(SIGNALS).map(([signal, code]) => [signal, () => finish(code)]);

  for (const [signal, handler] of handlers) process.on(signal, handler);
  process.on("exit", restore);
  out.on("error", hangUp);
  out.on("resize", onResize);
  emitKeypressEvents(stdin);
  stdin.on("keypress", onKey);
  stdin.on("end", hangUp);
  stdin.on("error", hangUp);
  stdin.setRawMode(true);
  stdin.resume();
  out.write(ENTER);
  tick();
  return closed;
}

function streamCalls(out) {
  const read = followHistory();
  const send = (calls) => {
    if (calls.length) out.write(calls.map((call) => `${JSON.stringify(call)}\n`).join(""));
  };
  return new Promise((resolve) => {
    const timer = setInterval(() => send(read()), POLL_MS);
    out.on("error", () => {
      clearInterval(timer);
      resolve();
    });
    send(recentCalls(read, Date.now()));
  });
}

const NEEDS_TERMINAL =
  "jobspipe live draws a full window for a person, so it needs a terminal. Open a second terminal window and run jobspipe live there, or run jobspipe live --json to stream the calls as JSON lines until you stop it";

export const liveCommand = {
  usage: "live [--clear] [flags]",
  summary: "watch the jobspipe calls your agents make on this computer, and pause spending",
  details: `Run it in a second window. It shows calls made with the jobspipe command on this computer.
Calls an agent makes through the hosted MCP server do not show here.

Keys: p pauses or resumes spending, c clears the view, q quits. A pause ends when you close the window.
While paused, a call that costs credits stops with exit code 4 and SPENDING_PAUSED. Free calls keep working.

Calls are kept in a small private file on this computer, without keys, email addresses or results.
Set JOBSPIPE_NO_HISTORY=1 to keep nothing. --json streams the calls as JSON lines.`,
  flags: ["clear"],
  async run(flags, positionals = []) {
    if (positionals.length) throw usage(`unexpected argument "${positionals[0]}"`);
    if (flags.clear) {
      clearHistory();
      process.stdout.write("Removed the saved calls and the last result.\n");
      return;
    }
    if (flags.json) return streamCalls(process.stdout);
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.TERM === "dumb") throw usage(NEEDS_TERMINAL);
    process.exitCode = await openLive();
  },
};
