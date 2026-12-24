import "./isolate.mjs";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_MARKERS } from "../lib/client.mjs";

export const BIN = fileURLToPath(new URL("../bin/jobspipe.mjs", import.meta.url));

const KILL_AFTER_MS = 30_000;
const NOWHERE = "http://127.0.0.1:9";
const NO_AGENT = Object.fromEntries(Object.values(AGENT_MARKERS).flat().map((name) => [name, ""]));
export const AS_AGENT = { CLAUDECODE: "1" };

const IN_TERMINAL = `
Object.defineProperty(process.stdout, "isTTY", { value: true });
await import(new URL(process.argv[1], "file://"));`;

export const PERSON = { isTerminal: true };
export const PERSON_ELSEWHERE = { isTerminal: true, isOtherShell: true };

function commandLine(args, { isTerminal, isOtherShell }) {
  const line = [process.execPath, ...(isTerminal ? ["--input-type=module", "-e", IN_TERMINAL, "--"] : []), BIN, ...args];
  return isOtherShell ? ["/bin/sh", "-c", '"$@"; exit $?', "sh", ...line] : line;
}

export function tempHome() {
  return mkdtempSync(join(tmpdir(), "jobspipe-cli-"));
}

function cutOff(res, text) {
  if (text === null) return res.destroy();
  res.writeHead(200, { "content-type": "application/json", "content-length": "5000" });
  res.write(text);
  setTimeout(() => res.destroy(), 30);
}

export async function startApi(respond = () => ({ body: { data: [] } })) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const isJson = (req.headers["content-type"] ?? "").includes("json");
      const seen = { method: req.method, url: req.url, headers: req.headers, raw, body: raw && isJson ? JSON.parse(raw) : undefined };
      requests.push(seen);
      const reply = respond(seen, requests.length);
      if (!reply) return;
      if (reply.cut !== undefined) return cutOff(res, reply.cut);
      res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
      res.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body ?? {}));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

export function run(args, { api, key = "jp_live_test", home = tempHome(), env = {}, stdin, stdinDelay = 0, keepOpen = false, cwd, isTerminal = false, isOtherShell = false, onStart } = {}) {
  const childEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, SHELL: "/bin/zsh", ...NO_AGENT, ...(isTerminal && { NO_COLOR: "1" }), ...env };
  childEnv.JOBSPIPE_BASE_URL ??= api?.url ?? NOWHERE;
  if (key) childEnv.JOBSPIPE_API_KEY = key;
  return new Promise((resolve) => {
    const [command, ...rest] = commandLine(args, { isTerminal, isOtherShell });
    const child = spawn(command, rest, { env: childEnv, cwd: cwd ?? home });
    onStart?.(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdin.on("error", () => {});
    if (stdin !== undefined) setTimeout(() => child.stdin.end(stdin), stdinDelay);
    else if (!keepOpen) child.stdin.end();
    const killer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    child.on("close", (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

export async function withApi(respond, body) {
  const api = await startApi(respond);
  try {
    return await body(api);
  } finally {
    api.close();
  }
}
