export const LOGO_WIDTH = 26;
export const INTRO_FRAMES = 24;
export const SWEEP_FRAMES = 40;

const HEIGHT = 20;
const BAR_HEIGHT = 5;
const BAR_DELAY = 5;
const SLIDE_FRAMES = 14;
const BARS = [
  { left: 0, width: 20, top: 0, tone: 3 },
  { left: 5, width: 21, top: 8, tone: 2 },
  { left: 1, width: 23, top: 15, tone: 1 },
];
const TRUE_COLOR = ["2;104;86;196", "2;141;128;209", "2;166;156;219", "2;204;198;235", "2;255;255;255"];
const COLOR_256 = ["5;62", "5;104", "5;146", "5;189", "5;231"];
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function toneAt(x, y, frame) {
  const index = BARS.findIndex(({ top }) => y >= top && y < top + BAR_HEIGHT);
  if (index < 0) return undefined;
  const { left, width, top, tone } = BARS[index];
  const progress = Math.min(1, Math.max(0, (frame - index * BAR_DELAY) / SLIDE_FRAMES));
  const shown = Math.round(width * (1 - (1 - progress) ** 3));
  const isEdgeRow = y === top || y === top + BAR_HEIGHT - 1;
  const inset = isEdgeRow ? 1 : 0;
  if (x < left + inset || x >= left + shown - inset) return undefined;
  const across = (x - left) / width;
  const sweep = ((frame - INTRO_FRAMES) / SWEEP_FRAMES) * 2.4 - 0.5;
  const light = 1.6 * Math.exp(-(((across + y / HEIGHT / 2 - sweep) / 0.14) ** 2));
  const threshold = (DITHER[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
  return Math.max(0, Math.min(TRUE_COLOR.length - 1, Math.floor(tone + 0.45 - 0.9 * across + light + threshold)));
}

export function logoRows(frame, trueColor) {
  const colors = trueColor ? TRUE_COLOR : COLOR_256;
  return Array.from({ length: HEIGHT / 2 }, (_, row) => {
    const cells = Array.from({ length: LOGO_WIDTH }, (_unused, x) => {
      const upper = colors[toneAt(x, row * 2, frame)];
      const lower = colors[toneAt(x, row * 2 + 1, frame)];
      if (!upper && !lower) return "\x1b[0m ";
      if (!lower) return `\x1b[0;38;${upper}m▀`;
      if (!upper) return `\x1b[0;38;${lower}m▄`;
      return `\x1b[0;38;${upper};48;${lower}m▀`;
    });
    return `${cells.join("")}\x1b[0m`;
  });
}
