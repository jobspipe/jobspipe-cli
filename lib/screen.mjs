import { emitKeypressEvents } from "node:readline";
import { INTRO_FRAMES, LOGO_WIDTH, SWEEP_FRAMES, logoRows } from "./logo.mjs";
import { newPicker, pressKey } from "./picker.mjs";

const MIN_COLS = 52;
const MIN_ROWS = 14;
const LOGO_COLS = 80;
const ROOMY_ROWS = 18;
const FRAME_MS = 45;
const LABEL_WIDTH = 22;
const EXAMPLE_QUESTION = "“Which companies in Berlin are hiring Rust engineers?”";
const EXAMPLE_COMMAND = "jobspipe count --by country --title rust";

const paint = (code) => (text) => (text ? `\x1b[${code}m${text}\x1b[0m` : "");
const bold = paint("1");
const dim = paint("2");
const purple = paint("38;5;141");
const green = paint("38;5;78");
const amber = paint("38;5;214");
const ANSI = /\x1b\[[\d;?]*[A-Za-z]/g;

export const visibleWidth = (line) => line.replace(ANSI, "").length;

export function canDrawScreen(env, cols, rows) {
  return env.TERM !== "dumb" && !env.NO_COLOR && cols >= MIN_COLS && rows >= MIN_ROWS;
}

export function hasTrueColor(env) {
  return /truecolor|24bit/i.test(env.COLORTERM ?? "");
}

function clip(line, width) {
  if (visibleWidth(line) <= width) return line;
  let left = width - 1;
  const kept = line.split(/(\x1b\[[\d;?]*[A-Za-z])/).map((part, i) => {
    if (i % 2) return part;
    const piece = part.slice(0, left);
    left -= piece.length;
    return piece;
  });
  return `${kept.join("")}\x1b[0m…`;
}

function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (joined.length <= width || !lines.at(-1)) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

const hint = (pairs) => pairs.map(([key, action]) => `${bold(key)}${dim(` ${action}`)}`).join("  ");
const column = (label, note) => `${label.padEnd(LABEL_WIDTH)} ${note ? dim(note) : ""}`.trimEnd();

function pickRow(row, isCurrent, showFiles) {
  const label = column(row.label, row.note);
  const head = `${isCurrent ? purple("❯") : " "} ${row.on ? purple("◼") : dim("◻")} ${isCurrent ? bold(row.label) + label.slice(row.label.length) : label}`;
  return showFiles ? [head, ...row.files.map((file) => `      ${dim(file)}`)] : [head];
}

function windowAround(groups, cursor, room) {
  const lines = groups.flat();
  if (lines.length <= room) return lines;
  const start = groups.slice(0, cursor).flat().length;
  const visible = Math.max(1, room - 1);
  const top = Math.max(0, Math.min(start - Math.floor(visible / 3), lines.length - visible));
  return [...lines.slice(top, top + visible), dim(`    ↑↓ ${lines.length - visible} more lines`)];
}

function pickPage({ rows, cursor, showFiles }) {
  const agents = rows.filter((row) => row.next);
  return {
    heading: bold(agents.length ? "Set up the agents on this computer" : "Install the command. No agents found yet."),
    list: (room) => windowAround(rows.map((row, i) => pickRow(row, i === cursor, showFiles)), cursor, room),
    footer: [dim("Your own settings stay as they are. Undo any time."), hint([["enter", "install"], ["space", "toggle"], ["d", "files"], ["q", "quit"]])],
  };
}

function capped(lines, room) {
  return lines.length <= room ? lines : [...lines.slice(0, Math.max(0, room - 1)), dim(`  and ${lines.length - Math.max(0, room - 1)} more`)];
}

function workPage({ rows }) {
  const list = rows.filter((row) => row.on).map((row) => `  ${purple("▒")} ${column(row.label, row.note)}`);
  return { heading: bold("Setting up"), list: (room) => capped(list, room), footer: [] };
}

function noteLines(notes, width) {
  return notes.flatMap((note) => wrap(note, width - 4).map((line, i) => `${i ? " " : amber("!")} ${line}`));
}

const noteRoom = (height) => Math.max(1, height - ROOMY_ROWS);

function donePage({ rows, notes, canSignIn }, width, height) {
  const on = rows.filter((row) => row.on);
  const hasAgent = on.some((row) => row.next);
  const list = on.map((row) => `  ${green("✓")} ${column(row.label, row.next ?? row.note)}`);
  const keys = canSignIn ? [["s", "sign in for the terminal"], ["enter", "finish"]] : [["enter", "finish"]];
  return {
    heading: `${green("✓")} ${bold("Ready")}${hasAgent ? dim("  restart each agent and sign in once") : ""}`,
    list: (room) => capped(list, room),
    footer: [
      ...capped(noteLines(notes, width), noteRoom(height)),
      ...(notes.length && height >= ROOMY_ROWS ? [""] : []),
      hasAgent ? "In a new agent session, ask:" : "Try it from your terminal:",
      purple(hasAgent ? EXAMPLE_QUESTION : EXAMPLE_COMMAND),
      hint(keys),
    ],
  };
}

export function hidesNotes({ notes }, cols, height) {
  return noteLines(notes, panelWidth(cols)).length > noteRoom(height);
}

const panelWidth = (cols) => (cols >= LOGO_COLS ? cols - LOGO_WIDTH - 5 : cols - 3);

export function renderScreen(state, { cols, height, frame, version, trueColor }) {
  const width = panelWidth(cols);
  const isRoomy = height >= ROOMY_ROWS;
  const { heading, list, footer } = { pick: pickPage, work: workPage, done: donePage }[state.stage](state, width, height);
  const header = ["", `${bold("JobsPipe CLI")}${dim(`  ${version}`)}`, ...(isRoomy ? [dim("Jobs, hiring companies, pay and tech stacks"), ""] : []), heading];
  const spacedFooter = footer.length && isRoomy ? ["", ...footer.slice(0, -1), "", footer.at(-1)] : footer;
  const room = Math.max(1, height - 1 - header.length - spacedFooter.length);
  const panel = [...header, ...list(room), ...spacedFooter].map((line) => clip(line, width));
  if (cols < LOGO_COLS) return panel.map((line) => `  ${line}`);
  const art = ["", ...logoRows(frame, trueColor)];
  const blank = " ".repeat(LOGO_WIDTH);
  return Array.from({ length: Math.max(panel.length, art.length) }, (_, i) => `  ${art[i] || blank}  ${panel[i] ?? ""}`);
}

function keyName({ name, ctrl, sequence }) {
  if (ctrl) return name === "c" ? "ctrl-c" : undefined;
  return name === "return" ? "enter" : name ?? sequence;
}

export function openScreen(rows, { version, stdin = process.stdin, out = process.stderr, onInterrupt }) {
  const trueColor = hasTrueColor(process.env);
  let state = newPicker(rows);
  let frame = 0;
  const restAt = INTRO_FRAMES + SWEEP_FRAMES;
  let drawn = 0;
  let drawnCols = out.columns;
  let settle;

  const draw = () => {
    const lines = renderScreen(state, { cols: out.columns, height: out.rows, frame, version, trueColor });
    const back = drawn && out.columns >= drawnCols ? `\x1b[${drawn}A` : "";
    out.write(`\x1b[?2026h${back}${lines.map((line) => `\r${line}\x1b[K\r\n`).join("")}\x1b[J\x1b[?2026l`);
    drawn = lines.length;
    drawnCols = out.columns;
  };
  const update = (next) => {
    state = next;
    draw();
  };
  const onKey = (_text, key) => {
    const name = keyName(key);
    if (state.stage === "work") {
      if (name === "ctrl-c") onInterrupt();
      return;
    }
    update(pressKey(state, name));
    if (state.outcome) settle?.(state);
  };
  const timer = setInterval(() => {
    if (frame < restAt || state.stage === "work") {
      frame = frame >= restAt ? INTRO_FRAMES : frame + 1;
      draw();
    }
  }, FRAME_MS);
  const showCursor = () => out.write("\x1b[?25h");

  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.on("keypress", onKey);
  out.on("resize", draw);
  process.on("exit", showCursor);
  out.write("\x1b[?25l");
  draw();

  const outcome = () => new Promise((resolve) => (settle = resolve));
  return {
    pick: outcome,
    work: () => update({ ...state, stage: "work", outcome: undefined }),
    done(result) {
      frame = INTRO_FRAMES;
      update({ ...state, ...result, stage: "done", outcome: undefined });
      return outcome();
    },
    hidesNotes: () => hidesNotes(state, out.columns, out.rows),
    close() {
      clearInterval(timer);
      frame = INTRO_FRAMES + SWEEP_FRAMES;
      draw();
      stdin.off("keypress", onKey);
      stdin.setRawMode(false);
      stdin.pause();
      out.off("resize", draw);
      process.off("exit", showCursor);
      showCursor();
    },
  };
}
