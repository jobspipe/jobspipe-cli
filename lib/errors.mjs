export const EXIT = { ok: 0, runtime: 1, usage: 2, auth: 3, limit: 4, partial: 5, interrupted: 130 };

export class CliError extends Error {
  constructor(exit, code, message, details = {}) {
    super(message);
    this.exit = exit;
    this.code = code;
    this.details = details;
  }
}

export function usage(message) {
  return new CliError(EXIT.usage, "INVALID_USAGE", message);
}

const SIGNUP = "https://jobspipe.dev/signup";

export function authRequired(message) {
  return new CliError(EXIT.auth, "AUTH_REQUIRED", message, { next_command: "jobspipe login" });
}

export function missingCredential() {
  return authRequired(`not signed in. Run jobspipe login, or export JOBSPIPE_API_KEY=jp_live_... (free key: ${SIGNUP})`);
}

export function hintForStatus(status, command) {
  if (status === 401) return `run jobspipe login or check JOBSPIPE_API_KEY (free key: ${SIGNUP})`;
  if (status === 402) return "the account is out of credits, buy more at https://jobspipe.dev/pricing";
  if (status === 429) return "rate limit exceeded, slow down and retry";
  if (status === 502 && command === "stack") return "scanner failed, retry or try --mode render";
  if (status === 504) return "upstream timed out, retry the request";
  return "";
}

const BY_STATUS = {
  400: [EXIT.usage, "INVALID_REQUEST"],
  401: [EXIT.auth, "AUTH_REQUIRED"],
  402: [EXIT.limit, "CREDITS_EXHAUSTED"],
  403: [EXIT.auth, "FORBIDDEN"],
  404: [EXIT.runtime, "NOT_FOUND"],
  422: [EXIT.usage, "INVALID_REQUEST"],
  429: [EXIT.limit, "RATE_LIMITED"],
};

function parseBody(text) {
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

export function fromResponse(status, text, retryAfterHeader, command) {
  const body = parseBody(text);
  const [exit, code] = BY_STATUS[status] ?? [EXIT.runtime, status >= 500 ? "SERVER_ERROR" : "API_ERROR"];
  const reason = String(body.message ?? body.error ?? text).slice(0, 800);
  const hint = hintForStatus(status, command);
  const retryAfter = Number(retryAfterHeader ?? body.retry_after_seconds);
  const isDailyLimit = /daily/i.test(`${body.error} ${body.code}`);
  const details = { status, retryable: status >= 500 || (status === 429 && !isDailyLimit) };
  if (Number.isFinite(retryAfter) && (retryAfterHeader || body.retry_after_seconds)) details.retry_after = retryAfter;
  if (status === 402 && body.checkout_url) details.checkout_url = body.checkout_url;
  if (status === 401) details.next_command = "jobspipe login";
  return new CliError(exit, code, `${status} ${reason}${hint ? ` (${hint})` : ""}`, details);
}

export function formatError(error, asJson) {
  const { retryable = false, ...details } = error.details ?? {};
  if (asJson) return `${JSON.stringify({ error: { code: error.code, message: error.message, retryable, ...details } })}\n`;
  const lines = [`jobspipe: ${error.message}`];
  if (details.checkout_url) lines.push(`  Buy credits: ${details.checkout_url}`);
  if (details.retry_after !== undefined) lines.push(`  Retry after: ${details.retry_after}s`);
  return `${lines.join("\n")}\n`;
}
