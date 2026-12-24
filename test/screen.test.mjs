import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { INTRO_FRAMES, LOGO_WIDTH, SWEEP_FRAMES, logoRows } from "../lib/logo.mjs";
import { newPicker, pressKey } from "../lib/picker.mjs";
import { canDrawScreen, renderScreen, visibleWidth } from "../lib/screen.mjs";

const plain = (line) => line.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
const AGENTS = ["Claude Code", "Codex", "Cursor", "Gemini CLI", "OpenCode", "Windsurf", "Cline", "Goose"];
const ROWS = [
  ...AGENTS.map((label, i) => ({ id: label, label, note: "skill + MCP", next: `sign in step ${i}`, on: true, files: [`~/.${i}/skills/jobspipe/SKILL.md`, `~/.${i}/config.json`] })),
  { id: "rules", label: "Prefer JobsPipe for hiring questions", note: "", on: false, files: ["~/.claude/CLAUDE.md"] },
];
const WIDE = { cols: 110, height: 40, frame: INTRO_FRAMES, version: "9.9.9", trueColor: true };
const press = (keys, rows = ROWS) => keys.reduce(pressKey, newPicker(rows));
const lines = (state, size = {}) => renderScreen(state, { ...WIDE, ...size }).map(plain);

test("the logo is three staggered bars once it has slid in", () => {
  const rows = logoRows(INTRO_FRAMES, true).map(plain);
  assert.equal(rows.length, 10);
  for (const row of rows) assert.equal(row.length, LOGO_WIDTH);
  const starts = [1, 5, 8].map((y) => rows[y].search(/\S/));
  assert.deepEqual(starts, [0, 5, 1]);
  assert.ok(rows[1].trimEnd().length < rows[5].trimEnd().length);
});

test("the logo starts empty and fills from the top bar down", () => {
  const ink = (frame, rows) => logoRows(frame, true).map(plain).filter((_, y) => rows.includes(y)).join("").replace(/ /g, "").length;
  assert.equal(ink(0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 0);
  const early = Math.floor(INTRO_FRAMES / 3);
  assert.ok(ink(early, [0, 1]) > ink(early, [8, 9]));
});

test("the logo uses 24-bit colour only when the terminal has it", () => {
  assert.match(logoRows(INTRO_FRAMES, true).join(""), /38;2;/);
  assert.doesNotMatch(logoRows(INTRO_FRAMES, false).join(""), /[34]8;2;/);
});

test("a wide window shows the logo beside the list, a narrow one only the list", () => {
  assert.ok(lines(press([])).some((line) => /▀.*Claude Code/.test(line)));
  const narrow = lines(press([]), { cols: 60 });
  assert.ok(!narrow.join("").includes("▀"));
  assert.ok(narrow.some((line) => line.includes("Claude Code")));
});

test("the choosing page shows the version, the marks, what each agent gets and the keys", () => {
  const text = lines(press(["down", "space"])).join("\n");
  assert.match(text, /JobsPipe CLI {2}9\.9\.9/);
  assert.match(text, /◼ Claude Code +skill \+ MCP/);
  assert.match(text, /❯ ◻ Codex/);
  assert.match(text, /enter install {2}space toggle {2}d files {2}q quit/);
});

for (const [cols, height] of [[52, 14], [60, 16], [80, 18], [80, 24], [110, 40]]) {
  test(`every page fits a ${cols}x${height} window, and the selected row stays in view`, () => {
    const pages = [[], ["d"], ["d", ...Array(8).fill("down")], Array(5).fill("down")].map((keys) => press(keys));
    for (const state of [...pages, { ...press([]), stage: "work" }, { ...press([]), stage: "done", notes: ["Left x alone: y"] }]) {
      const drawn = renderScreen(state, { ...WIDE, cols, height });
      assert.ok(drawn.length < height, `${drawn.length} lines`);
      for (const line of drawn) assert.ok(visibleWidth(line) < cols, plain(line));
      if (!state.stage || state.stage === "pick") assert.ok(drawn.map(plain).some((line) => line.includes(`❯`)), "cursor hidden");
    }
  });
}

test("the ready page ticks what was set up, says how to sign in, and gives a first question", () => {
  const text = lines({ ...press(["down", "space"]), stage: "done", notes: ["npm could not install it"], canSignIn: true }).join("\n");
  assert.match(text, /✓ Ready/);
  assert.match(text, /✓ Claude Code +sign in step 0/);
  assert.doesNotMatch(text, /Codex/);
  assert.match(text, /! npm could not install it/);
  assert.match(text, /new agent session, ask:/);
  assert.match(text, /s sign in/);
});

test("the ready page without an agent suggests a command, not an agent session", () => {
  const rows = [{ id: "install", label: "jobspipe command", note: "npm", on: true, files: [] }];
  const text = lines({ ...press([], rows), stage: "done", notes: [] }).join("\n");
  assert.doesNotMatch(text, /agent session/);
  assert.match(text, /jobspipe count/);
});

test("the ready page takes s for sign in, and enter or q to finish", () => {
  const done = { ...press([]), stage: "done", canSignIn: true };
  assert.equal(pressKey(done, "s").outcome, "sign-in");
  assert.equal(pressKey(done, "enter").outcome, "finish");
  assert.equal(pressKey(done, "q").outcome, "finish");
  assert.equal(pressKey({ ...done, canSignIn: false }, "s").outcome, undefined);
});

test("the screen is skipped where it could not be drawn well", () => {
  const good = { TERM: "xterm-256color" };
  assert.equal(canDrawScreen(good, 80, 24), true);
  assert.equal(canDrawScreen({ TERM: "dumb" }, 80, 24), false);
  assert.equal(canDrawScreen({ ...good, NO_COLOR: "1" }, 80, 24), false);
  assert.equal(canDrawScreen(good, 40, 24), false);
  assert.equal(canDrawScreen(good, 80, 10), false);
});

test("the light leaves no trace on the logo once it has passed", () => {
  assert.deepEqual(logoRows(INTRO_FRAMES + SWEEP_FRAMES, true), logoRows(INTRO_FRAMES, true));
});

test("a blank line separates the warnings from the first question", () => {
  const drawn = lines({ ...press([]), stage: "done", notes: ["npm could not install it"] }, { cols: 70 }).map((line) => line.trim());
  const note = drawn.indexOf("! npm could not install it");
  assert.deepEqual(drawn.slice(note + 1, note + 3), ["", "In a new agent session, ask:"]);
});
