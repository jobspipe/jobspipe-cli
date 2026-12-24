import { usage } from "./errors.mjs";

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const NOT_COUNTRIES = new Set(["EU", "EZ", "QO", "UN", "XA", "XB", "ZZ"]);
const OTHER_NAMES = {
  USA: "US", "U.S.": "US", "U.S.A.": "US", AMERICA: "US", "UNITED STATES OF AMERICA": "US", GBR: "GB", "GREAT BRITAIN": "GB", ENGLAND: "GB",
  UAE: "AE", "CZECH REPUBLIC": "CZ", HOLLAND: "NL", "THE NETHERLANDS": "NL", TURKEY: "TR", "SOUTH KOREA": "KR", KOREA: "KR",
};
const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

function currentCode(code) {
  return new Intl.Locale(`und-${code}`).region;
}

function isCountry(code) {
  return /^[A-Z]{2}$/.test(code) && !NOT_COUNTRIES.has(code) && currentCode(code) === code && names.of(code) !== undefined;
}

function codeFor(text) {
  if (OTHER_NAMES[text]) return OTHER_NAMES[text];
  if (/^[A-Z]{2}$/.test(text) && isCountry(currentCode(text))) return currentCode(text);
  return LETTERS.flatMap((first) => LETTERS.map((second) => first + second))
    .find((code) => isCountry(code) && names.of(code).toUpperCase() === text);
}

export function countryCode(value, label) {
  const text = String(value).trim().toUpperCase();
  if (isCountry(text)) return text;
  const problem = `${label} needs a two-letter country code, not "${value}"`;
  if (text.includes(",")) throw usage(`${problem}. Give one code at a time${label.startsWith("--") ? ` and repeat ${label}` : ""}`);
  const code = codeFor(text);
  throw usage(code ? `${problem}. Use ${code}` : `${problem}, e.g. US or DE`);
}
