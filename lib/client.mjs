import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { assertSpendingAllowed, waitOutStalePause } from "./activity.mjs";
import { last, lastInt } from "./args.mjs";
import { CliError, EXIT, MAYBE_CHARGED, fromResponse } from "./errors.mjs";

const DEFAULT_BASE_URL = "https://api.jobspipe.dev";
const DEFAULT_TIMEOUT_SECONDS = 120;
const LONGEST_WAIT_SECONDS = 5;
const MAX_ATTEMPTS = 5;

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export const AGENT_MARKERS = {
  codex: ["CODEX_THREAD_ID", "CODEX_SANDBOX"],
  "gemini-cli": ["GEMINI_CLI"],
  opencode: ["OPENCODE"],
  cursor: ["CURSOR_AGENT"],
  goose: ["GOOSE_TERMINAL"],
  cline: ["CLINE_ACTIVE"],
  "claude-code": ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"],
};

function isSet(name, env = process.env) {
  return !["", "0", "false", "no", "off"].includes((env[name] ?? "").trim().toLowerCase());
}

export function callingAgent(env = process.env) {
  return Object.keys(AGENT_MARKERS).find((name) => AGENT_MARKERS[name].some((marker) => isSet(marker, env)));
}

export function userAgent() {
  if (isSet("DO_NOT_TRACK") || isSet("JOBSPIPE_NO_TELEMETRY")) return "jobspipe-cli";
  const agent = callingAgent();
  return `jobspipe-cli/${VERSION} (${process.platform}; ${process.arch}${agent ? `; agent=${agent}` : ""})`;
}

export function baseUrl(flags) {
  return (last(flags, "base-url") || process.env.JOBSPIPE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function timeoutMs(flags) {
  return (lastInt(flags, "timeout") || DEFAULT_TIMEOUT_SECONDS) * 1000;
}

const NEVER_CONNECTED = /^(connect|getaddrinfo)$/;
const NO_CONNECTION = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)$/;
const BAD_CERTIFICATE = /^(CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|INVALID_CA$|INVALID_PURPOSE$|HOSTNAME_MISMATCH$|PATH_LENGTH_EXCEEDED$|ERR_TLS_CERT_)/;
const FAILED_HANDSHAKE = /^(ERR_TLS_HANDSHAKE_TIMEOUT|ERR_SSL_(WRONG_VERSION_NUMBER|UNSUPPORTED_PROTOCOL|NO_PROTOCOLS_AVAILABLE|SSLV3_ALERT_HANDSHAKE_FAILURE|TLSV1_ALERT_PROTOCOL_VERSION|TLSV1_UNRECOGNIZED_NAME|TLSV1_ALERT_INSUFFICIENT_SECURITY))$/;
const NEVER_SENT = [NO_CONNECTION, BAD_CERTIFICATE, FAILED_HANDSHAKE];

export function wasSent({ cause }) {
  if (!cause?.code) return false;
  return !NEVER_SENT.some((pattern) => pattern.test(cause.code)) && ![cause, ...(cause.errors ?? [])].some(({ syscall }) => NEVER_CONNECTED.test(syscall ?? ""));
}

function connectionLost(url, isPaid) {
  const message = `the connection to ${new URL(url).host} was lost before the whole answer arrived${isPaid ? `. ${MAYBE_CHARGED}` : ""}`;
  return new CliError(EXIT.runtime, "CONNECTION_LOST", message, { retryable: !isPaid });
}

export async function send(url, options, ms, { isPaid = false } = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
    return { response, text: await response.text() };
  } catch (error) {
    if (error.name === "TimeoutError") {
      throw new CliError(EXIT.runtime, "TIMEOUT", `no answer after ${ms / 1000}s. ${MAYBE_CHARGED}`);
    }
    if (response || wasSent(error)) throw connectionLost(url, isPaid);
    throw new CliError(EXIT.runtime, "NETWORK_ERROR", `could not reach ${new URL(url).host}: ${error.cause?.code ?? error.message}`, { retryable: true });
  }
}

function isShortRateLimit({ code, details }) {
  return code === "RATE_LIMITED" && details?.retryable && details.retry_after <= LONGEST_WAIT_SECONDS;
}

async function whileWaiting(context, isPaid, work) {
  context.isWaiting = isPaid;
  try {
    return await work();
  } finally {
    context.isWaiting = false;
  }
}

async function callOnce(context, { method, path, body, credits }) {
  const { flags, token, command } = context;
  const isPaid = credits !== 0;
  const headers = { Authorization: `Bearer ${token}`, "User-Agent": userAgent() };
  if (body) headers["Content-Type"] = "application/json";
  const { response, text } = await whileWaiting(context, isPaid, () => send(
    `${baseUrl(flags)}${path}`,
    { method, headers, body: body && JSON.stringify(body) },
    timeoutMs(flags),
    { isPaid },
  ));
  if (!response.ok) throw fromResponse(response.status, text, response.headers.get("retry-after"), command, { isPaid });
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError(EXIT.runtime, "INVALID_RESPONSE", `the API did not answer with JSON${isPaid ? `. ${MAYBE_CHARGED}` : ""}`);
  }
}

export async function callApi(context, request) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      if (request.credits !== 0) {
        await waitOutStalePause();
        assertSpendingAllowed({ graceMs: 0 });
      }
      return await callOnce(context, request);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS || !isShortRateLimit(error)) throw error;
      await sleep(error.details.retry_after * (1 + Math.random() * attempt) * 1000);
    }
  }
}
