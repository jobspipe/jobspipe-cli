import { spawnSync } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { last } from "./args.mjs";
import { callApi } from "./client.mjs";
import { usage } from "./errors.mjs";
import { atomicWrite, inspect } from "./files.mjs";
import { readStdin } from "./filters.mjs";

const NAME = "JOBSPIPE_API_KEY";
const LINE = new RegExp(`^(?:export\\s+)?${NAME}=.*$`, "m");

function git(file, ...args) {
  return spawnSync("git", args, { cwd: dirname(file), stdio: "ignore" }).status;
}

function readRegular(path) {
  const file = inspect(path);
  if (file.problem) throw usage(`cannot edit ${path}: ${file.problem}`);
  return file.text ?? "";
}

function appendLine(text, line) {
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
}

function ignore(file) {
  if (git(file, "rev-parse", "--is-inside-work-tree") !== 0 || git(file, "check-ignore", "-q", file) === 0) return;
  const path = resolve(dirname(file), ".gitignore");
  atomicWrite(path, appendLine(readRegular(path), `/${basename(file)}`), 0o644);
  if (git(file, "check-ignore", "-q", file) !== 0) throw usage(`git would still pick up ${file}. Ignore it first, nothing was saved`);
}

async function keyCheck(flags, key) {
  try {
    await callApi({ flags, token: key }, { method: "GET", path: "/v1/account", credits: 0 });
    return "The key works.";
  } catch (error) {
    if (error.details?.status === 401 || error.details?.status === 403) throw error;
    return `The key could not be checked: ${error.message}`;
  }
}

export async function runEnv(flags, positionals) {
  if (positionals.length > 1 || (positionals.length && positionals[0] !== "-")) throw usage(`unexpected argument "${positionals[0]}"`);
  const file = resolve(last(flags, "file") ?? ".env");
  const key = positionals.length ? await readStdin() : (last(flags, "api-key") ?? process.env[NAME] ?? "").trim();
  if (!key) throw usage(`no key to save. Export ${NAME}, or pipe the key to jobspipe env -`);
  if (!/^jp_live_[\w-]+$/.test(key)) throw usage("that is not a JobsPipe API key. Keys start with jp_live_");
  if (git(file, "ls-files", "--error-unmatch", file) === 0) throw usage(`git tracks ${file}, so a key there would be committed. Choose another with --file`);
  const text = readRegular(file);
  const hasKey = LINE.test(text);
  if (hasKey && !flags.overwrite) throw usage(`${file} already has ${NAME}. Pass --overwrite to replace it`);
  const checked = await keyCheck(flags, key);
  ignore(file);
  const line = `${NAME}=${key}`;
  atomicWrite(file, hasKey ? text.replace(LINE, () => line) : appendLine(text, line), 0o600);
  process.stdout.write(`Saved ${NAME} to ${file}. ${checked}\n`);
}
