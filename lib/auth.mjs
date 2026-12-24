import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmdirSync, statSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { last, lastInt } from "./args.mjs";
import { baseUrl, send, timeoutMs, userAgent } from "./client.mjs";
import { CliError, EXIT, authRequired, missingCredential } from "./errors.mjs";
import { atomicWrite, configDir, inspect, removeFile } from "./files.mjs";

const SCOPE = "openid profile email offline_access";
const LOGIN_WAIT_SECONDS = 300;
const RENEW_BEFORE_MS = 60_000;
const LOCK_WAIT_MS = 30_000;

const credentialsPath = () => join(configDir(), "credentials.json");

function readSession(base) {
  const { text } = inspect(credentialsPath());
  if (!text) return undefined;
  try {
    const session = JSON.parse(text);
    return session.base_url === base && session.access_token ? session : undefined;
  } catch {
    return undefined;
  }
}

function saveSession(session) {
  atomicWrite(credentialsPath(), `${JSON.stringify(session, null, 2)}\n`, 0o600);
}

function signInFailed(code, message) {
  return new CliError(EXIT.auth, code, message, { next_command: "jobspipe login" });
}

async function requestToken(session, form, ms) {
  const { response, text } = await send(session.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent() },
    body: new URLSearchParams({ client_id: session.client_id, ...form }).toString(),
  }, ms);
  if (response.status >= 500) throw new CliError(EXIT.runtime, "SERVER_ERROR", `sign-in service answered ${response.status}, retry shortly`, { retryable: true });
  if (!response.ok) throw signInFailed("LOGIN_REJECTED", "the sign-in was rejected or has ended. Run jobspipe login");
  const token = JSON.parse(text);
  if (!token.access_token) throw signInFailed("LOGIN_REJECTED", "the sign-in service sent no token. Run jobspipe login");
  return {
    ...session,
    access_token: token.access_token,
    refresh_token: token.refresh_token ?? session.refresh_token,
    expires_at: Date.now() + (token.expires_in ?? 3600) * 1000,
  };
}

function isStale(lock) {
  try {
    return Date.now() - statSync(lock).mtimeMs > LOCK_WAIT_MS;
  } catch {
    return false;
  }
}

async function withLock(body) {
  const lock = `${credentialsPath()}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (isStale(lock)) {
        rmdirSync(lock);
        continue;
      }
      if (Date.now() > deadline) throw new CliError(EXIT.runtime, "LOCKED", "another jobspipe command is renewing the sign-in, retry shortly", { retryable: true });
      await sleep(50);
    }
  }
  try {
    return await body();
  } finally {
    rmdirSync(lock);
  }
}

const isFresh = (session) => session.expires_at - Date.now() > RENEW_BEFORE_MS;

async function sessionToken(flags) {
  const base = baseUrl(flags);
  const saved = readSession(base);
  if (!saved) throw missingCredential();
  if (isFresh(saved)) return saved.access_token;
  return withLock(async () => {
    const current = readSession(base);
    if (!current) throw missingCredential();
    if (isFresh(current)) return current.access_token;
    if (!current.refresh_token) throw authRequired("the sign-in has expired. Run jobspipe login");
    const renewed = await requestToken(current, { grant_type: "refresh_token", refresh_token: current.refresh_token }, timeoutMs(flags));
    saveSession(renewed);
    return renewed.access_token;
  });
}

export function credentialSource(flags) {
  if (last(flags, "api-key")) return "--api-key";
  if (process.env.JOBSPIPE_API_KEY?.trim()) return "JOBSPIPE_API_KEY";
  return readSession(baseUrl(flags)) ? "login" : null;
}

export function credential(flags) {
  return last(flags, "api-key") || process.env.JOBSPIPE_API_KEY?.trim() || sessionToken(flags);
}

async function discover(base, ms) {
  const { response, text } = await send(`${base}/.well-known/oauth-authorization-server`, { headers: { "User-Agent": userAgent() } }, ms);
  const metadata = response.ok ? JSON.parse(text) : {};
  const endpoints = [metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint];
  const { origin } = new URL(base);
  const isOurs = metadata.issuer === base && endpoints.every((url) => url && new URL(url).origin === origin);
  if (!isOurs) throw signInFailed("LOGIN_UNAVAILABLE", `${base} did not describe a sign-in this version understands. Update jobspipe-cli or use an API key`);
  return metadata;
}

async function register(metadata, redirectUri, ms) {
  const { response, text } = await send(metadata.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": userAgent() },
    body: JSON.stringify({
      client_name: "JobsPipe CLI",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  }, ms);
  const clientId = response.ok ? JSON.parse(text).client_id : undefined;
  if (!clientId) throw signInFailed("LOGIN_UNAVAILABLE", `could not start the sign-in (HTTP ${response.status})`);
  return clientId;
}

function openBrowser(url) {
  const [command, args] = { darwin: ["open", [url]], win32: ["rundll32", ["url.dll,FileProtocolHandler", url]] }[process.platform] ?? ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

async function listen() {
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, redirectUri: `http://127.0.0.1:${server.address().port}/callback` };
}

function waitForCallback(server, { state, issuer, seconds }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(signInFailed("LOGIN_TIMEOUT", "the sign-in was not finished in time. Run jobspipe login again")), seconds * 1000);
    const settle = (finish, value) => {
      clearTimeout(timer);
      finish(value);
    };
    server.on("request", (req, res) => {
      const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
      const isOurs = req.method === "GET" && pathname === "/callback" && searchParams.get("state") === state;
      const answer = (status, text, done) => {
        res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", Connection: "close" });
        res.end(text, done);
      };
      if (!isOurs) return answer(400, "This is not the sign-in jobspipe is waiting for.");
      const code = searchParams.get("code");
      const answeredBy = searchParams.get("iss");
      if (code && (!answeredBy || answeredBy === issuer)) {
        return answer(200, "Signed in to JobsPipe. You can close this tab and go back to your terminal.", () => settle(resolve, code));
      }
      const reason = code ? "another server answered the sign-in" : "the sign-in was declined";
      return answer(400, `JobsPipe: ${reason}.`, () => settle(reject, signInFailed("LOGIN_DENIED", reason)));
    });
  });
}

export async function runLogin(flags) {
  const base = baseUrl(flags);
  const ms = timeoutMs(flags);
  const metadata = await discover(base, ms);
  const { server, redirectUri } = await listen();
  try {
    const clientId = await register(metadata, redirectUri, ms);
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    const url = new URL(metadata.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code", client_id: clientId, redirect_uri: redirectUri, scope: SCOPE, state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    }).toString();
    const callback = waitForCallback(server, { state, issuer: metadata.issuer, seconds: lastInt(flags, "timeout") || LOGIN_WAIT_SECONDS });
    if (!flags["no-open"]) openBrowser(url.href);
    process.stderr.write(`${flags["no-open"] ? "Open this link on this computer to sign in" : "Finish signing in in your browser. If it did not open, use this link"}:\n${url.href}\n`);
    const code = await callback;
    const session = { base_url: base, client_id: clientId, token_endpoint: metadata.token_endpoint };
    saveSession(await requestToken(session, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }, ms));
  } finally {
    server.closeAllConnections();
    server.close();
  }
  process.stderr.write("Signed in to JobsPipe.\n");
  if (process.env.JOBSPIPE_API_KEY) process.stderr.write("JOBSPIPE_API_KEY is also set and is used first. Unset it to use this sign-in.\n");
}

export function runLogout() {
  removeFile(credentialsPath());
  process.stdout.write("Signed out on this computer.\n");
  if (process.env.JOBSPIPE_API_KEY) process.stdout.write("JOBSPIPE_API_KEY is still set in your shell.\n");
}
