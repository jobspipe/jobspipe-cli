import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";

export function configDir() {
  if (process.platform === "win32" && process.env.APPDATA) return join(process.env.APPDATA, "jobspipe");
  const base = process.env.XDG_CONFIG_HOME;
  return join(base && isAbsolute(base) ? base : join(homedir(), ".config"), "jobspipe");
}

export function tilde(path) {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function inspect(path) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return { text: null, mode: 0o600 };
    throw error;
  }
  if (stat.isSymbolicLink()) return { problem: "it is a symlink" };
  if (!stat.isFile()) return { problem: "it is not a regular file" };
  return { text: readFileSync(path, "utf8"), mode: stat.mode & 0o777 };
}

export function atomicWrite(path, text, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.jobspipe-${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(temporary, text, { mode, flag: "wx" });
    chmodSync(temporary, mode);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function removeFile(path) {
  rmSync(path, { force: true });
}

export function removeEmptyDir(path) {
  try {
    rmdirSync(path);
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST", "ENOTDIR"].includes(error.code)) throw error;
  }
}

export function findOnPath(name) {
  const suffixes = process.platform === "win32" ? [".cmd", ".exe", ""] : [""];
  const dirs = (process.env.PATH ?? "").split(delimiter).filter((dir) => dir && !/[\\/](_npx|node_modules)[\\/]/.test(dir));
  return dirs.flatMap((dir) => suffixes.map((suffix) => join(dir, name + suffix))).find((path) => existsSync(path));
}
