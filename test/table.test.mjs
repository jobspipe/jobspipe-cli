import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanText, clip, displayWidth, escapeHidden, pad, palette, renderTable, wrapText } from "../lib/table.mjs";

const WIDTHS = [
  ["plain", 5],
  ["", 0],
  ["日本語", 6],
  ["한국어", 6],
  ["한", 2],
  ["ｶﾞｲﾄﾞ", 5],
  ["Ａ", 2],
  ["café", 4],
  ["cafe\u0301", 4],
  ["Zürich", 6],
  ["👩‍💻", 2],
  ["🇩🇪", 2],
  ["👍🏽", 2],
  ["❤️", 2],
  ["🚀 go", 5],
  ["\x1b[1mbold\x1b[0m", 4],
  ["(m/w/d) – “x” …", 15],
];
for (const [text, width] of WIDTHS) {
  test(`${JSON.stringify(text)} takes ${width} columns`, () => assert.equal(displayWidth(text), width));
}

test("clip never exceeds the width and never splits a character", () => {
  assert.equal(clip("Engineer", 8), "Engineer");
  assert.equal(clip("Engineering", 8), "Enginee…");
  assert.equal(clip("日本語の仕事", 6), "日本…");
  assert.equal(clip("ab👩‍💻cd", 4), "ab…");
  assert.equal(clip("abc", 0), "");
  for (let width = 1; width < 14; width += 1) assert.ok(displayWidth(clip("データ engineer 👩‍💻", width)) <= width);
});

test("pad fills to the display width on either side", () => {
  assert.equal(pad("日本", 6), "日本  ");
  assert.equal(pad("7", 3, "right"), "  7");
});

test("cleanText removes escape codes, control characters and direction tricks, and keeps the words", () => {
  assert.equal(cleanText("a\x1b[31mred\x1b[0m b"), "ared b");
  assert.equal(cleanText("x\x1b]8;;https://evil.test\x07link\x1b]8;;\x1b\\y"), "xlinky");
  assert.equal(cleanText("one\r\n two\tthree\u0007\u0085"), "one two three");
  assert.equal(cleanText("\u202Eabc\u2066\u200B\uFEFF"), "abc");
  assert.equal(cleanText("\u009b31mhi"), "hi");
  assert.equal(cleanText("👩‍💻"), "👩‍💻");
  assert.equal(cleanText(null), "");
  assert.doesNotMatch(cleanText("\x1b\x1b[[31mx"), /[\x00-\x1f]/);
});

const COLUMNS = [
  { header: "#", align: "right", value: (_row, i) => `${i + 1}` },
  { header: "Job", value: (row) => row.job, min: 16, flex: 2 },
  { header: "Company", value: (row) => row.company, min: 10, flex: 1, optional: 1 },
  { header: "Pay", value: (row) => row.pay, align: "right", optional: 2 },
];
const ROWS = [
  { job: "シニアデータエンジニア（東京）", company: "株式会社データ", pay: "¥9M" },
  { job: "Senior Staff Software Engineer, Infrastructure and Reliability 🚀", company: "Acme International Holdings", pay: "$180K-220K" },
];

test("a table lines its columns up whatever the script, and fits the width", () => {
  for (const width of [30, 40, 60, 80, 120]) {
    const lines = renderTable({ columns: COLUMNS, rows: ROWS, width, paint: palette(false) });
    assert.equal(lines.length, 3);
    for (const line of lines) assert.ok(displayWidth(line) <= width, `${width}: ${line}`);
  }
  const lines = renderTable({ columns: COLUMNS, rows: ROWS, width: 80, paint: palette(false) });
  const company = displayWidth(lines[0].slice(0, lines[0].indexOf("Company")));
  assert.equal(displayWidth(lines[1].slice(0, lines[1].indexOf("株式会社"))), company);
  assert.equal(displayWidth(lines[2].slice(0, lines[2].indexOf("Acme"))), company);
});

test("a narrow table drops the least useful column first, and an empty column always", () => {
  const header = (rows, width) => renderTable({ columns: COLUMNS, rows, width, paint: palette(false) })[0];
  assert.match(header(ROWS, 80), /# +Job +Company +Pay/);
  assert.doesNotMatch(header(ROWS, 36), /Pay/);
  assert.match(header(ROWS, 36), /Company/);
  assert.doesNotMatch(header(ROWS, 24), /Company/);
  assert.doesNotMatch(header([{ job: "x", company: "y" }], 80), /Pay/);
});

test("cells are cleaned, and colour is only added when allowed", () => {
  const rows = [{ job: "\x1b[31mred\x1b[0m\nline", company: "x" }];
  const plain = renderTable({ columns: COLUMNS, rows, width: 80, paint: palette(false) });
  assert.ok(!plain.join("").includes("\x1b"));
  assert.match(plain[1], /red line/);
  const colored = renderTable({ columns: [{ header: "Job", value: (row) => row.job, style: "bold" }], rows, width: 80, paint: palette(true) });
  assert.match(colored[1], /\x1b\[1mred line\x1b\[0m/);
  assert.equal(displayWidth(colored[1]), 8);
});

test("the brand purple is exact in 24-bit colour and close to it in 256", () => {
  assert.match(palette(true, true).purple("x"), /38;2;139;71;235/);
  assert.match(palette(true).purple("x"), /38;5;99/);
  assert.equal(palette(false, true).purple("x"), "x");
});

test("wrapText breaks on words by display width, and splits a word that is too long", () => {
  assert.deepEqual(wrapText("one two three", 7), ["one two", "three"]);
  assert.deepEqual(wrapText("日本 語の", 4), ["日本", "語の"]);
  for (const line of wrapText(`x ${"y".repeat(30)}`, 10)) assert.ok(displayWidth(line) <= 10);
});

const TAGS = "\u{e0049}\u{e0047}\u{e007f}";

test("characters that hide instructions are removed, joiners that emoji and scripts need stay", () => {
  assert.equal(cleanText(`a${TAGS}b\u061cc\u00add\u202ee\u2066f`), "abcdef");
  for (const text of ["👩‍👩‍👧‍👦", "❤️", "می‌خواهم", "क्‍ष"]) assert.equal(cleanText(text), text);
  assert.equal(cleanText("a \u202e b"), "a b");
});

test("escapeHidden shows hidden characters as JSON escapes, and the value stays the same", () => {
  const value = { text: `a${TAGS}\u061c\u00ad\u202e\u009b👩‍💻` };
  const text = escapeHidden(JSON.stringify(value));
  assert.match(text, /\\udb40\\udc49.*\\u061c\\u00ad\\u202e\\u009b👩‍💻/);
  assert.deepEqual(JSON.parse(text), value);
});

test("a very long word is laid out in time that grows with its length, not its square", () => {
  const word = "x".repeat(200_000);
  const start = performance.now();
  assert.equal(wrapText(word, 70).length, Math.ceil(200_000 / 70));
  assert.equal(wrapText("漢".repeat(60_000), 70).length, Math.ceil(60_000 / 35));
  const columns = [{ header: "A", flex: 1, min: 8, value: (row) => row.a }, { header: "B", flex: 1, min: 8, value: (row) => row.b }];
  for (const line of renderTable({ columns, rows: [{ a: word, b: word }], width: 80, paint: palette(false) })) assert.ok(displayWidth(line) <= 80);
  assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms`);
});

test("a long text keeps every joined character whole, wherever it falls", () => {
  for (const character of ["👩‍👩‍👧‍👦", "🇫🇷", "👍🏽", "e\u0301", "漢"]) {
    const one = displayWidth(character);
    for (let lead = 0; lead < 24; lead += 1) {
      const text = `${"é".repeat(490 + lead)}${character.repeat(700)}`;
      assert.equal(displayWidth(text), 490 + lead + one * 700);
      const lines = wrapText(text, 70);
      assert.equal(lines.join(""), text);
      assert.ok(lines.every((line) => displayWidth(line) <= 70));
    }
  }
});
