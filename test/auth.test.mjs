import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, run, startApi, tempHome, withApi } from "./helpers.mjs";

const CREDENTIALS = ".config/jobspipe/credentials.json";
const read = (home, path) => readFileSync(join(home, path), "utf8");

async function signInServer({ issuer, approve = true, iss, refresh = true } = {}) {
  let challenge;
  let refreshed = 0;
  const respond = ({ method, url, raw, headers }) => {
    const { pathname, searchParams } = new URL(url, api.url);
    if (pathname === "/.well-known/oauth-authorization-server") {
      return { body: { issuer: issuer ?? api.url, authorization_endpoint: `${api.url}/authorize`, token_endpoint: `${api.url}/token`, registration_endpoint: `${api.url}/register` } };
    }
    if (pathname === "/register") return { status: 201, body: { client_id: "client-1" } };
    if (pathname === "/authorize") {
      challenge = searchParams.get("code_challenge");
      const back = new URL(searchParams.get("redirect_uri"));
      back.searchParams.set("state", searchParams.get("state"));
      back.searchParams.set("iss", iss ?? api.url);
      back.searchParams.set(approve ? "code" : "error", approve ? "code-1" : "access_denied");
      return { status: 302, headers: { location: back.href } };
    }
    if (pathname === "/token") {
      const form = new URLSearchParams(raw);
      if (form.get("grant_type") === "refresh_token") {
        refreshed += 1;
        if (!refresh || form.get("refresh_token") !== "refresh-1") return { status: 400, body: { error: "invalid_grant" } };
        return { body: { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 } };
      }
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (proof !== challenge || form.get("code") !== "code-1") return { status: 400, body: { error: "invalid_grant" } };
      return { body: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 } };
    }
    return { body: { email: "a@b.test", auth: headers.authorization, method } };
  };
  const api = await startApi(respond);
  return { ...api, refreshes: () => refreshed };
}

function login(api, home, visit = (url) => fetch(url)) {
  return new Promise((resolve) => {
    const env = { PATH: process.env.PATH, HOME: home, JOBSPIPE_BASE_URL: api.url };
    const child = spawn(process.execPath, [BIN, "login", "--no-open", "--timeout", "3"], { env });
    let stderr = "";
    let visited = false;
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      const url = /(http\S+\/authorize\S+)\n/.exec(stderr)?.[1];
      if (!url || visited) return;
      visited = true;
      Promise.resolve(visit(url)).catch(() => {});
    });
    child.on("close", (code) => resolve({ code, stderr }));
  });
}

async function withServer(options, body) {
  const api = await signInServer(options);
  try {
    await body(api, tempHome());
  } finally {
    api.close();
  }
}

test("login signs in with PKCE, keeps the token private, and later calls use it", () =>
  withServer({}, async (api, home) => {
    const result = await login(api, home);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(statSync(join(home, CREDENTIALS)).mode & 0o777, 0o600);
    assert.doesNotMatch(result.stderr, /access-1|refresh-1/);
    const account = await run(["account"], { api, home, key: null });
    assert.equal(JSON.parse(account.stdout).auth, "Bearer access-1");
  }));

test("login registers a public client for a loopback address and does not ask for the agents scope", () =>
  withServer({}, async (api, home) => {
    await login(api, home);
    const { body } = api.requests.find(({ url }) => url === "/register");
    assert.equal(body.token_endpoint_auth_method, "none");
    assert.match(body.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const authorize = new URL(api.requests.find(({ url }) => url.startsWith("/authorize")).url, api.url);
    assert.equal(authorize.searchParams.get("scope"), "openid profile email offline_access");
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  }));

const REFUSED_LOGINS = [
  ["the person declines", { approve: false }, undefined],
  ["another issuer answers", { iss: "https://evil.test" }, undefined],
  ["the server names another issuer", { issuer: "https://evil.test" }, undefined],
  ["the callback carries the wrong state", {}, async (url) => {
    const back = new URL(new URL(url).searchParams.get("redirect_uri"));
    back.search = "?code=code-1&state=wrong";
    await fetch(back);
  }],
];
for (const [name, options, visit] of REFUSED_LOGINS) {
  test(`login saves nothing when ${name}`, () =>
    withServer(options, async (api, home) => {
      const result = await login(api, home, visit);
      assert.equal(result.code, 3, result.stderr);
      assert.ok(!existsSync(join(home, CREDENTIALS)));
    }));
}

function saveLogin(home, api, overrides = {}) {
  mkdirSync(join(home, ".config/jobspipe"), { recursive: true });
  const session = { base_url: api.url, client_id: "client-1", token_endpoint: `${api.url}/token`, access_token: "access-1", refresh_token: "refresh-1", expires_at: Date.now() + 3_600_000, ...overrides };
  writeFileSync(join(home, CREDENTIALS), JSON.stringify(session));
}

test("an expired login is renewed once, even by several commands at the same time", () =>
  withServer({}, async (api, home) => {
    saveLogin(home, api, { expires_at: 0 });
    const results = await Promise.all([1, 2, 3].map(() => run(["account"], { api, home, key: null })));
    for (const result of results) assert.equal(JSON.parse(result.stdout).auth, "Bearer access-2", result.stderr);
    assert.equal(api.refreshes(), 1);
  }));

test("a login that cannot be renewed asks for a new one", () =>
  withServer({ refresh: false }, async (api, home) => {
    saveLogin(home, api, { expires_at: 0 });
    const result = await run(["account", "--agent"], { api, home, key: null });
    assert.equal(result.code, 3);
    assert.equal(JSON.parse(result.stderr).error.next_command, "jobspipe login");
  }));

test("an API key wins over a saved login", () =>
  withServer({}, async (api, home) => {
    saveLogin(home, api);
    assert.equal(JSON.parse((await run(["account"], { api, home })).stdout).auth, "Bearer jp_live_test");
  }));

test("a saved login is never sent to another host", () =>
  withServer({}, async (api, home) => {
    saveLogin(home, api, { base_url: "https://api.jobspipe.dev" });
    const result = await run(["account"], { api, home, key: null });
    assert.equal(result.code, 3);
    assert.equal(api.requests.length, 0);
  }));

test("logout removes the saved login", () =>
  withServer({}, async (api, home) => {
    saveLogin(home, api);
    assert.equal((await run(["logout"], { api, home, key: null })).code, 0);
    assert.ok(!existsSync(join(home, CREDENTIALS)));
  }));

test("doctor reports the credential in use without printing it", () =>
  withServer({}, async (api, home) => {
    const result = await run(["doctor", "--json"], { api, home });
    assert.equal(result.code, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.credential, "JOBSPIPE_API_KEY");
    assert.equal(report.account.email, "a@b.test");
    assert.doesNotMatch(JSON.stringify({ ...report, account: undefined }), /jp_live_test/);
  }));

test("doctor exits 3 when nobody is signed in", async () => {
  const result = await run(["doctor", "--json"], { key: null });
  assert.equal(result.code, 3);
  assert.equal(JSON.parse(result.stdout).credential, null);
});

function repo() {
  const home = tempHome();
  spawnSync("git", ["init", "-q"], { cwd: home });
  return home;
}

test("env saves a checked key to an ignored .env and never prints it", () =>
  withServer({}, async (api) => {
    const home = repo();
    writeFileSync(join(home, ".env"), "A=1");
    const result = await run(["env"], { api, home });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(read(home, ".env"), "A=1\nJOBSPIPE_API_KEY=jp_live_test\n");
    assert.match(read(home, ".gitignore"), /^\/?\.env$/m);
    assert.equal(statSync(join(home, ".env")).mode & 0o777, 0o600);
    assert.doesNotMatch(result.stdout + result.stderr, /jp_live_test/);
  }));

test("env refuses a file git tracks", () =>
  withServer({}, async (api) => {
    const home = repo();
    writeFileSync(join(home, ".env"), "A=1\n");
    spawnSync("git", ["add", "-f", ".env"], { cwd: home });
    const result = await run(["env"], { api, home });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /git/);
    assert.equal(read(home, ".env"), "A=1\n");
  }));

test("env keeps a key that is there unless --overwrite, and reads a new one from stdin", () =>
  withServer({}, async (api, home) => {
    writeFileSync(join(home, ".env"), "JOBSPIPE_API_KEY=old\nB=2\n");
    assert.equal((await run(["env"], { api, home })).code, 2);
    const result = await run(["env", "-", "--overwrite"], { api, home, key: null, stdin: "jp_live_new\n" });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(read(home, ".env"), "JOBSPIPE_API_KEY=jp_live_new\nB=2\n");
  }));

test("env does not save a key the API rejects, or text that is not a key", () =>
  withApi(() => ({ status: 401, body: { error: "Invalid API key" } }), async (api) => {
    const home = tempHome();
    assert.equal((await run(["env"], { api, home })).code, 3);
    assert.equal((await run(["env"], { api, home, key: "nope\nX=1" })).code, 2);
    assert.ok(!existsSync(join(home, ".env")));
  }));
