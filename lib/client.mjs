import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { last, lastInt } from "./args.mjs";
import { CliError, EXIT, fromResponse } from "./errors.mjs";

const DEFAULT_BASE_URL = "https://api.jobspipe.dev";
const DEFAULT_TIMEOUT_SECONDS = 120;
const LONGEST_WAIT_SECONDS = 5;
const MAX_ATTEMPTS = 5;

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const AGENT_MARKERS = {
  codex: ["CODEX_THREAD_ID", "CODEX_SANDBOX"],
  "gemini-cli": ["GEMINI_CLI"],
  opencode: ["OPENCODE"],
  cursor: ["CURSOR_AGENT"],
  goose: ["GOOSE_TERMINAL"],
  cline: ["CLINE_ACTIVE"],
  "claude-code": ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"],
};

function isSet(name) {
  return !["", "0", "false", "no", "off"].includes((process.env[name] ?? "").trim().toLowerCase());
}

export function userAgent() {
  if (isSet("DO_NOT_TRACK") || isSet("JOBSPIPE_NO_TELEMETRY")) return "jobspipe-cli";
  const agent = Object.keys(AGENT_MARKERS).find((name) => AGENT_MARKERS[name].some(isSet));
  return `jobspipe-cli/${VERSION} (${process.platform}; ${process.arch}${agent ? `; agent=${agent}` : ""})`;
}

export function baseUrl(flags) {
  return (last(flags, "base-url") || process.env.JOBSPIPE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function timeoutMs(flags) {
  return (lastInt(flags, "timeout") || DEFAULT_TIMEOUT_SECONDS) * 1000;
}

export async function send(url, options, ms) {
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
    return { response, text: await response.text() };
  } catch (error) {
    if (error.name === "TimeoutError") {
      throw new CliError(EXIT.runtime, "TIMEOUT", `no answer after ${ms / 1000}s. The call may still have been charged, so check jobspipe account`);
    }
    throw new CliError(EXIT.runtime, "NETWORK_ERROR", `could not reach ${new URL(url).host}: ${error.cause?.code ?? error.message}`, { retryable: true });
  }
}

function isShortRateLimit({ code, details }) {
  return code === "RATE_LIMITED" && details?.retryable && details.retry_after <= LONGEST_WAIT_SECONDS;
}

async function callOnce({ flags, token, command }, { method, path, body }) {
  const headers = { Authorization: `Bearer ${token}`, "User-Agent": userAgent() };
  if (body) headers["Content-Type"] = "application/json";
  const { response, text } = await send(
    `${baseUrl(flags)}${path}`,
    { method, headers, body: body && JSON.stringify(body) },
    timeoutMs(flags),
  );
  if (!response.ok) throw fromResponse(response.status, text, response.headers.get("retry-after"), command);
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError(EXIT.runtime, "INVALID_RESPONSE", "the API did not answer with JSON");
  }
}

export async function callApi(context, request) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await callOnce(context, request);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS || !isShortRateLimit(error)) throw error;
      await sleep(error.details.retry_after * (1 + Math.random() * attempt) * 1000);
    }
  }
}
