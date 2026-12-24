import { execFileSync } from "node:child_process";
import { historyIsOff, holdsSecret, lastResultPath, masked } from "./activity.mjs";
import { CliError, EXIT, usage } from "./errors.mjs";
import { atomicWrite, inspect } from "./files.mjs";
import { narrows } from "./filters.mjs";
import { isRecord } from "./format.mjs";

const EMPTY = { command: undefined, rows: undefined, more: undefined };

let isReported = false;

function readSaved() {
  try {
    const saved = JSON.parse(inspect(lastResultPath()).text ?? "{}");
    if (!isRecord(saved)) return EMPTY;
    const rows = Array.isArray(saved.rows) && saved.rows.every(isRecord) ? saved.rows : undefined;
    const more = isRecord(saved.more) ? saved.more : saved.more === null ? null : undefined;
    return { command: saved.command, rows, more, shell: saved.shell, heldKey: saved.heldKey === true || undefined, isLatest: saved.isLatest === true || undefined };
  } catch {
    return EMPTY;
  }
}

export const lastResult = () => (historyIsOff() ? EMPTY : readSaved());

function report(message, error) {
  if (!isReported) process.stderr.write(`jobspipe: ${message} (${error.code ?? error.message})\n`);
  isReported = true;
}

function parentsByProcess() {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] });
  return new Map(table.trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number)));
}

function runsInside(shell) {
  if (shell === process.ppid) return true;
  try {
    const parents = parentsByProcess();
    const seen = new Set();
    for (let id = process.ppid; id && !seen.has(id); id = parents.get(id)) {
      if (id === shell) return true;
      seen.add(id);
    }
  } catch {
    return false;
  }
  return false;
}

export function endPlace() {
  const { command, rows, more, shell, heldKey } = readSaved();
  if ((more === undefined && !heldKey) || !runsInside(shell)) return;
  try {
    atomicWrite(lastResultPath(), `${JSON.stringify({ command, rows })}\n`, 0o600);
  } catch (error) {
    report("the place of your last search could not be cleared, so do not use --more: it would continue an older search", error);
  }
}

function save(session) {
  if (historyIsOff()) return false;
  try {
    atomicWrite(lastResultPath(), `${JSON.stringify(session)}\n`, 0o600);
    return true;
  } catch (error) {
    report("this result could not be saved, so jobspipe open and --more cannot use it", error);
    return false;
  }
}

function placeAfter(nextSearch) {
  const { cursor: _cursor, ...search } = nextSearch ?? {};
  const heldKey = holdsSecret(JSON.stringify(search)) || undefined;
  return { more: heldKey ? undefined : nextSearch ?? null, shell: process.ppid, heldKey, isLatest: (nextSearch && !heldKey && !narrows(search)) || undefined };
}

export function rememberRows(command, rows, { nextSearch, isMore = false }) {
  const { more, shell, heldKey, isLatest, ...last } = lastResult();
  const earlier = isMore && last.command === command ? last.rows ?? [] : [];
  const added = rows.map(({ label, url }) => ({ label: masked(label), url }));
  const place = command === "jobs" ? placeAfter(nextSearch) : { more, shell, heldKey, isLatest };
  const isSaved = save({ command, rows: [...earlier, ...added], ...place });
  return { first: earlier.length + 1, isSaved, canContinue: isSaved && Boolean(place.more) };
}

export function noLastResult(what) {
  const reason = historyIsOff()
    ? "JOBSPIPE_NO_HISTORY is set, so results are not kept"
    : 'Only your last search is kept, when it worked and was shown in a terminal. Search first, e.g. jobspipe jobs --title "data engineer"';
  return new CliError(EXIT.usage, "NO_LAST_RESULT", `there is no saved result to ${what}. ${reason}`);
}

function isWhole({ cursor, limit, ...search }, isLatest) {
  const isPage = typeof cursor === "string" && cursor !== "" && (limit === undefined || (Number.isInteger(limit) && limit > 0));
  return isPage && (isLatest || narrows(search));
}

export function searchToContinue() {
  const { more, shell, heldKey, isLatest } = lastResult();
  if (heldKey) throw new CliError(EXIT.usage, "NO_LAST_RESULT", "the last search held something that looked like a key, so it was not saved. Use the --cursor command it printed");
  if (more === undefined) throw noLastResult("continue");
  if (more === null) throw new CliError(EXIT.usage, "NO_MORE_ROWS", "the last jobs search has no more jobs");
  if (!isWhole(more, isLatest)) throw usage("the saved search is damaged, so nothing was sent. Run your search again");
  return { search: more, isFromHere: shell === process.ppid };
}
