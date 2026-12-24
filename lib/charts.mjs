const BLOCKS = "▁▂▃▄▅▆▇█";
const ASCII_BLOCKS = "_.:-=+*#";

const usable = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

export function sparkline(values, { ascii = false } = {}) {
  const heights = values.map(usable);
  const largest = heights.reduce((most, value) => Math.max(most, value), 0);
  const levels = ascii ? ASCII_BLOCKS : BLOCKS;
  const top = levels.length - 1;
  return heights.map((value) => levels[value ? Math.max(1, Math.round((value / largest) * top)) : 0]).join("");
}

export function bar(value, largest, width, { ascii = false } = {}) {
  if (!usable(value) || !usable(largest) || !(width >= 1)) return "";
  const share = Math.min(1, value / largest);
  return (ascii ? "#" : "█").repeat(Math.max(1, Math.round(share * width)));
}

export function change(percent, { ascii = false } = {}) {
  if (!Number.isFinite(percent)) return "";
  const size = Math.round(Math.abs(percent));
  if (!size) return "0%";
  const [up, down] = ascii ? ["+", "-"] : ["▲ ", "▼ "];
  return `${percent > 0 ? up : down}${size.toLocaleString("en-US")}%`;
}
