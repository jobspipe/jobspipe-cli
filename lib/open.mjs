import { openBrowser, webLink } from "./browser.mjs";
import { CliError, EXIT, usage } from "./errors.mjs";
import { outputMode } from "./mode.mjs";
import { agentText } from "./output.mjs";
import { lastResult, noLastResult } from "./session.mjs";
import { cleanText } from "./table.mjs";

function chosenRow([text, extra]) {
  if (text === undefined) throw usage("which row? e.g. jobspipe open 1");
  if (extra !== undefined) throw usage(`unexpected argument "${extra}"`);
  const { rows } = lastResult();
  if (!rows) throw noLastResult("open");
  if (!rows.length) throw usage("the last result has no rows to open");
  const number = /^\d+$/.test(text) ? Number(text) : 0;
  if (!rows[number - 1]) throw usage(`there is no row "${text}". Choose 1 to ${rows.length}`);
  const { label, url } = rows[number - 1];
  const link = webLink(url);
  if (!link) throw new CliError(EXIT.runtime, "NO_LINK", `row ${number} has no web link to open`);
  return { row: number, label: cleanText(label), url: link };
}

export function runOpen(flags, positionals) {
  const chosen = chosenRow(positionals);
  if (!flags["no-open"]) openBrowser(chosen.url);
  const summary = `${flags["no-open"] ? "Row" : "Opened row"} ${chosen.row}: ${chosen.label}`;
  const text = {
    json: () => `${JSON.stringify(chosen, null, 2)}\n`,
    agent: () => agentText({ summary, data: [{ url: chosen.url }] }),
    human: () => `${summary}\n${chosen.url}\n`,
  }[outputMode(flags)]();
  process.stdout.write(text);
}

export const openCommand = {
  usage: "open N",
  summary: "open row N of the last result in your browser, free",
  flags: ["no-open"],
  run: runOpen,
};
