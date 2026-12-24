const GAP = "  ";
const ESCAPES = /(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[@-_]?/g;
const HIDING = "\\u00ad\\u061c\\u200b\\u200e\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff\\ufff9-\\ufffb\\u{e0000}-\\u{e007f}";
const INVISIBLE = new RegExp(`[\\x00-\\x1f\\x7f-\\x9f${HIDING}\\p{Cs}]`, "gu");
const HIDES_TEXT = new RegExp(`[${HIDING}]`, "gu");
const UNSEEN_IN_JSON = new RegExp(`[\\x7f-\\x9f${HIDING}]`, "gu");
const ASCII = /^[\x20-\x7e]*$/;
const STYLE = /\x1b\[[\d;?]*[A-Za-z]/g;
const WIDE = [
  [0x1100, 0x115f], [0x2329, 0x232a], [0x2e80, 0x303e], [0x3041, 0x4dbf], [0x4e00, 0xa4cf], [0xa960, 0xa97f], [0xac00, 0xd7a3],
  [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe6f], [0xff01, 0xff60], [0xffe0, 0xffe6], [0x16fe0, 0x18dff], [0x1b000, 0x1b2ff],
  [0x1f200, 0x1f265], [0x20000, 0x3fffd],
];
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const CHUNK = 512;
const segmentsOf = (text) => Array.from(segmenter.segment(text), ({ segment }) => segment);

function chunkEnd(text, start) {
  const end = start + CHUNK;
  return /[\ud800-\udbff]/.test(text[end - 1] ?? "") ? end + 1 : end;
}

function charactersOf(text) {
  if (ASCII.test(text)) return text.split("");
  const characters = [];
  let unfinished = "";
  for (let start = 0, end; start < text.length; start = end) {
    end = chunkEnd(text, start);
    const segments = segmentsOf(unfinished + text.slice(start, end));
    unfinished = end < text.length ? segments.pop() : "";
    for (const segment of segments) characters.push(segment);
  }
  return characters;
}

function codePointWidth(char) {
  if (/[\p{Mn}\p{Me}\p{Cf}\p{Cc}]/u.test(char)) return 0;
  if (/\p{Emoji_Presentation}/u.test(char)) return 2;
  const code = char.codePointAt(0);
  return WIDE.some(([from, to]) => code >= from && code <= to) ? 2 : 1;
}

function characterWidth(character) {
  if (/^[\x20-\x7e]$/.test(character)) return 1;
  if (character.includes("\ufe0f") && character.length > 1) return 2;
  const halfWidthMarks = character.match(/(?<=.)[\uff9e\uff9f]/gu)?.length ?? 0;
  return Math.max(...Array.from(character, codePointWidth)) + halfWidthMarks;
}

export function displayWidth(text) {
  if (ASCII.test(text)) return text.length;
  return charactersOf(text.replace(STYLE, "")).reduce((sum, character) => sum + characterWidth(character), 0);
}

export function cleanText(value) {
  return String(value ?? "").replace(ESCAPES, "").replace(/\s+/g, " ").replace(INVISIBLE, "").replace(/ {2,}/g, " ").trim();
}

const escapeUnits = (character) => character.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");

export const withoutHidden = (text) => text.replace(HIDES_TEXT, "");
export const escapeHidden = (json) => json.replace(UNSEEN_IN_JSON, escapeUnits);
export const isPlainText = (text) => text.search(INVISIBLE) === -1;

function takeColumns(text, width) {
  let kept = "";
  let used = 0;
  for (const character of charactersOf(text)) {
    used += characterWidth(character);
    if (used > width) break;
    kept += character;
  }
  return kept;
}

export function clip(text, width) {
  if (displayWidth(text) <= width) return text;
  return width < 1 ? "" : `${takeColumns(text, width - 1).trimEnd()}…`;
}

export function pad(text, width, align = "left") {
  const space = " ".repeat(Math.max(0, width - displayWidth(text)));
  return align === "right" ? space + text : text + space;
}

function piecesOf(word, width) {
  const whole = displayWidth(word);
  if (whole <= width) return word ? [{ text: word, width: whole }] : [];
  const pieces = [];
  for (const character of charactersOf(word)) {
    const added = characterWidth(character);
    const last = pieces.at(-1);
    if (last && last.width + added <= width) {
      last.text += character;
      last.width += added;
    } else pieces.push({ text: character, width: added });
  }
  return pieces;
}

export function wrapText(text, width) {
  const lines = [];
  for (const piece of text.split(" ").flatMap((word) => piecesOf(word, width))) {
    const line = lines.at(-1);
    if (line && line.width + 1 + piece.width <= width) {
      line.text += ` ${piece.text}`;
      line.width += 1 + piece.width;
    } else lines.push({ ...piece });
  }
  return lines.map((line) => line.text);
}

const paint = (code) => (text) => (text ? `\x1b[${code}m${text}\x1b[0m` : "");
const unpainted = (text) => text;

export function palette(useColor, trueColor = false) {
  const codes = { bold: "1", dim: "2", red: "31", green: "32", amber: "33", purple: trueColor ? "38;2;139;71;235" : "38;5;99" };
  return Object.fromEntries(Object.entries(codes).map(([name, code]) => [name, useColor ? paint(code) : unpainted]));
}

const totalWidth = (columns) => columns.reduce((sum, { width }) => sum + width, GAP.length * (columns.length - 1));

function fitColumns(columns, width) {
  const fitted = columns.map((column) => ({ ...column }));
  while (totalWidth(fitted) > width) {
    const [widest] = fitted.filter((column) => column.flex && column.width > column.min).sort((a, b) => b.width / b.flex - a.width / a.flex);
    if (!widest) break;
    widest.width -= 1;
  }
  if (totalWidth(fitted) <= width) return fitted;
  const leastUseful = Math.max(...columns.map(({ optional = 0 }) => optional));
  return leastUseful ? fitColumns(columns.filter(({ optional }) => optional !== leastUseful), width) : fitted;
}

export function renderTable({ columns, rows, width, paint: colors }) {
  const measured = columns.flatMap((column) => {
    const cells = rows.map((row, i) => cleanText(column.value(row, i)));
    if (!cells.some(Boolean)) return [];
    const natural = Math.max(...[column.header, ...cells].map(displayWidth));
    const min = Math.min(column.min ?? natural, natural);
    return [{ ...column, cells, width: column.flex ? Math.min(natural, Math.max(width, min)) : natural, min }];
  });
  const fitted = fitColumns(measured, width);
  const line = (textOf, styleOf) => fitted.map((column, i) => {
    const isLast = i === fitted.length - 1;
    const room = isLast ? Math.max(1, Math.min(column.width, width - totalWidth(fitted) + column.width)) : column.width;
    const text = clip(textOf(column), room);
    const space = " ".repeat(Math.max(0, room - displayWidth(text)));
    const painted = styleOf(column)(text);
    if (column.align === "right") return space + painted;
    return isLast ? painted : painted + space;
  }).join(GAP);
  return [
    line(({ header }) => header, () => colors.dim),
    ...rows.map((_row, i) => line(({ cells }) => cells[i], ({ style }) => colors[style] ?? unpainted)),
  ];
}
