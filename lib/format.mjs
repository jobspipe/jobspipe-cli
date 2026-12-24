import { cleanText } from "./table.mjs";

const DAY_MS = 86_400_000;
const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CAD: "CA$", AUD: "A$", SGD: "S$", BRL: "R$", ILS: "₪" };

export const isMissing = (value) => value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
export const plainNumber = (value) => String(value);
export const groupedNumber = (value) => Number(value).toLocaleString("en-US");
export const plural = (count, [one, many], number = plainNumber) => `${number(count)} ${count === 1 ? one : many}`;
export const isoDay = (value) => /^\d{4}-\d{2}-\d{2}/.exec(value ?? "")?.[0];
export const dayBefore = (days, now = Date.now()) => new Date(now - days * DAY_MS).toISOString().slice(0, 10);

export const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const recordsOf = (list) => (Array.isArray(list) ? list.filter(isRecord) : []);

export function pick(record, fields) {
  if (!isRecord(record)) return record;
  return Object.fromEntries(fields.filter((field) => field in record).map((field) => [field, record[field]]));
}

export function relativeDate(value, now = Date.now()) {
  const day = isoDay(value);
  const days = Math.round((Date.parse(isoDay(new Date(now).toISOString())) - Date.parse(day)) / DAY_MS);
  if (!Number.isFinite(days)) return "";
  if (days < 0) return day;
  if (days === 0) return "today";
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return days < 365 ? `${Math.floor(days / 30)}mo` : `${Math.floor(days / 365)}y`;
}

export function agoText(value, now) {
  const text = relativeDate(value, now);
  return /^\d+[a-z]+$/.test(text) ? `${text} ago` : text;
}

function shortAmount(amount) {
  if (amount >= 999_500) return `${Number((amount / 1_000_000).toFixed(1))}M`;
  return amount >= 1000 ? `${Math.round(amount / 1000)}K` : `${Math.round(amount)}`;
}

function currencyMark(code) {
  if (SYMBOLS[code]) return SYMBOLS[code];
  return /^[A-Z]{3}$/.test(code ?? "") ? `${code} ` : undefined;
}

export function payRange(row) {
  const isLocal = Boolean(row.min_annual_salary || row.max_annual_salary);
  const [min, max] = isLocal ? [row.min_annual_salary, row.max_annual_salary] : [row.min_annual_salary_usd, row.max_annual_salary_usd];
  const mark = currencyMark(isLocal ? row.salary_currency : "USD");
  if (!mark || (!min && !max)) return "";
  if (!max) return `${mark}${shortAmount(min)}+`;
  if (!min) return `to ${mark}${shortAmount(max)}`;
  const [low, high] = [shortAmount(min), shortAmount(max)];
  return low === high ? `${mark}${low}` : `${mark}${low}-${high}`;
}

export function money(amount, currency) {
  const mark = currencyMark(currency) ?? "";
  return `${mark}${groupedNumber(Math.round(amount))}`;
}

export function cellText(value) {
  if (isMissing(value)) return "";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value) && value.every((item) => typeof item !== "object")) return cleanText(value.join(", "));
  return cleanText(typeof value === "object" ? JSON.stringify(value) : value);
}
