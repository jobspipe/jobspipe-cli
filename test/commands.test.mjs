import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, run, tempHome, withApi } from "./helpers.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test("--flag=value is the same as --flag value", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title=rust", "--limit", "2"], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body, { job_title_or: ["rust"], limit: 2 });
  }));

const REFUSED = [
  ["an unknown flag, naming the close one", ["jobs", "--titel", "rust"], /--titel.*--title/],
  ["a flag another command owns", ["stack", "stripe.com", "--title", "rust"], /--title/],
  ["a limit that is not a number", ["jobs", "--title", "rust", "--limit", "ten"], /--limit/],
  ["a flag with no value", ["jobs", "--title"], /--title.*value/],
  ["a flag followed by another flag instead of a value", ["jobs", "--title", "--remote"], /--title.*value/],
  ["a value on a switch", ["jobs", "--remote=yes"], /--remote/],
  ["a JSON array as the filter", ["jobs", '["rust"]'], /JSON object/],
  ["a stray word", ["jobs", "rust"], /rust/],
  ["an unknown command, naming the close one", ["job"], /job.*jobs/],
  ["a search with no filter", ["jobs"], /--latest/],
  ["a search with only a limit", ["jobs", "--limit", "5"], /--latest/],
  ["an unfiltered companies search", ["companies"], /filter/],
  ["count with no dimension", ["count", "--title", "rust"], /--by/],
  ["salary with neither title nor occupation", ["salary", "--country", "US"], /--title/],
  ["changes with no date", ["changes", "123"], /--since/],
  ["a country name, giving its code", ["jobs", "--country", "Germany", "--title", "rust"], /--country.*"Germany".*DE/],
  ["a country name in any case", ["jobs", "--country", "united kingdom", "--title", "rust"], /GB/],
  ["a three-letter country code", ["jobs", "--country", "USA", "--title", "rust"], /\bUS\b/],
  ["UK, which is not the ISO code", ["jobs", "--country", "uk", "--title", "rust"], /GB/],
  ["a code no country has", ["jobs", "--country", "ZZ", "--title", "rust"], /two-letter/],
  ["a group of countries", ["jobs", "--country", "EU", "--title", "rust"], /two-letter/],
  ["several countries in one value", ["jobs", "--country", "DE,FR", "--title", "rust"], /repeat --country/],
  ["a country name to exclude", ["jobs", "--exclude-country", "France", "--title", "rust"], /--exclude-country.*FR/],
  ["a country name for count", ["count", "--by", "city", "--country", "Germany"], /DE/],
  ["a country name for companies", ["companies", "--country", "Germany"], /DE/],
  ["a country name for salary", ["salary", "--title", "nurse", "--country", "Germany"], /DE/],
  ["a country name for tech", ["tech", "snowflake", "--country", "Germany"], /DE/],
  ["a country name in a JSON filter", ["jobs", '{"job_country_code_or":["Germany"]}'], /job_country_code_or.*DE/],
  ["a country name to exclude in a JSON filter", ["jobs", '{"job_title_or":["rust"],"job_country_code_not":["France"]}'], /job_country_code_not.*FR/],
];
for (const [name, args, message] of REFUSED) {
  test(`refuses ${name} and sends nothing`, () =>
    withApi(undefined, async (api) => {
      const result = await run(args, { api });
      assert.equal(result.code, 2, result.stderr);
      assert.match(result.stderr, message);
      assert.equal(api.requests.length, 0);
    }));
}

test("--latest allows a search with no filter", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--latest", "--limit", "3"], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body, { limit: 3 });
  }));

test("a filter piped in late still arrives", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--limit", "2"], { api, stdin: '{"job_title_or":["rust"]}', stdinDelay: 400 });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body, { job_title_or: ["rust"], limit: 2 });
  }));

test("- merges piped filters with flags", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title", "rust", "-"], { api, stdin: '{"remote":true}', stdinDelay: 300 });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body, { job_title_or: ["rust"], remote: true });
  }));

test("piped input that flags would ignore is refused, not dropped", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title", "rust"], { api, stdin: '{"remote":true}' });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /pass -/i);
    assert.equal(api.requests.length, 0);
  }));

test("an open stdin that never sends anything does not block a flag search", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title", "rust"], { api, keepOpen: true });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(api.requests.length, 1);
  }));

const REQUESTS = [
  ["count", ["count", "--by", "country", "--by", "seniority", "--title", "rust"], "POST", "/v1/jobs/aggregate", { job_title_or: ["rust"], group_by: ["country", "seniority"] }],
  ["companies", ["companies", "--description", "kafka", "--limit", "4"], "POST", "/v1/jobs/companies", { description_or: ["kafka"], limit: 4 }],
  ["company", ["company", "383", "--sections", "header,trends"], "GET", "/v1/jobs/companies/383?sections=header%2Ctrends", undefined],
  ["changes", ["changes", "383", "--since", "2026-12-01"], "GET", "/v1/jobs/companies/383/changes?since=2026-12-01", undefined],
  ["salary", ["salary", "--title", "data engineer", "--country", "us", "--seniority", "senior"], "POST", "/v1/insights/salary/benchmark", { title: "data engineer", country: "US", seniority: "senior" }],
  ["layoffs", ["layoffs", "--state", "ca", "--min-employees", "100", "--limit", "5"], "GET", "/v1/layoffs?state=CA&min_employees=100&limit=5", undefined],
  ["tech", ["tech", "snowflake", "dbt", "--country", "us", "--limit", "3"], "POST", "/v1/companies/search", { company_technology_slug_or: ["snowflake", "dbt"], company_country_code_or: ["US"], limit: 3 }],
  ["plan", ["plan", "senior rust jobs in Berlin"], "POST", "/v1/jobs/plan", { query: "senior rust jobs in Berlin" }],
  ["account", ["account"], "GET", "/v1/account", undefined],
  ["feedback", ["feedback", "salary is wrong", "--category", "data_quality", "--job-id", "jp_1"], "POST", "/v1/feedback", { message: "salary is wrong", category: "data_quality", job_ids: ["jp_1"] }],
  ["stack given a URL", ["stack", "https://www.stripe.com/pricing", "--mode", "html"], "POST", "/v1/stack/scan", { domain: "www.stripe.com", mode: "html" }],
];
for (const [name, args, method, url, body] of REQUESTS) {
  test(`${name} calls ${method} ${url.split("?")[0]}`, () =>
    withApi(undefined, async (api) => {
      const result = await run(args, { api });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(api.requests[0].method, method);
      assert.equal(api.requests[0].url, url);
      assert.deepEqual(api.requests[0].body, body);
      assert.equal(api.requests[0].headers.authorization, "Bearer jp_live_test");
    }));
}

test("a company key cannot escape its path", () =>
  withApi(undefined, async (api) => {
    await run(["company", "../../account"], { api });
    assert.equal(api.requests[0].url, "/v1/jobs/companies/..%2F..%2Faccount");
  }));

test("--dry-run prints the request and its credit ceiling without a key or a call", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--limit", "10", "--dry-run", "--max-credits", "5"], { api, key: null });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      dry_run: true,
      method: "POST",
      path: "/v1/jobs/search",
      body: { job_title_or: ["rust"], limit: 10 },
      estimated_max_credits: 10,
      max_credits: 5,
      within_budget: false,
    });
    assert.equal(api.requests.length, 0);
  }));

const CEILINGS = [
  [["jobs", "--title", "a"], 25],
  [["jobs", '{"job_title_or":["a"],"limit":10,"include_technologies":true}'], 20],
  [["jobs", "--title", "a", "--max-results", "60"], 60],
  [["count", "--by", "country"], 5],
  [["companies", "--title", "a", "--limit", "10"], 30],
  [["tech", "dbt"], 75],
  [["company", "1"], 3],
  [["changes", "1", "--since", "2026-12-01"], 3],
  [["salary", "--title", "a"], 3],
  [["stack", "a.com"], 5],
  [["plan", "a"], 0],
  [["account"], 0],
];
for (const [args, credits] of CEILINGS) {
  test(`${args.join(" ")} can cost at most ${credits} credits`, async () => {
    const result = await run([...args, "--dry-run"]);
    assert.equal(JSON.parse(result.stdout).estimated_max_credits, credits, result.stderr);
  });
}

test("--max-credits refuses a call that could cost more, before sending it", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--limit", "10", "--max-credits", "5"], { api });
    assert.equal(result.code, 4);
    assert.match(result.stderr, /10 credits/);
    assert.equal(api.requests.length, 0);
  }));

const FAILURES = [
  [400, 2, "INVALID_REQUEST", false],
  [401, 3, "AUTH_REQUIRED", false],
  [402, 4, "CREDITS_EXHAUSTED", false],
  [403, 3, "FORBIDDEN", false],
  [404, 1, "NOT_FOUND", false],
  [429, 4, "RATE_LIMITED", true],
  [502, 1, "SERVER_ERROR", true],
];
for (const [status, code, name, retryable] of FAILURES) {
  test(`HTTP ${status} exits ${code} as ${name}`, () =>
    withApi(() => ({ status, body: { error: "boom", checkout_url: "https://pay.test/x" }, headers: { "retry-after": "7" } }), async (api) => {
      const result = await run(["jobs", "--title", "rust", "--agent"], { api });
      assert.equal(result.code, code);
      const { error } = JSON.parse(result.stderr);
      assert.equal(error.code, name);
      assert.equal(error.status, status);
      assert.equal(error.retryable, retryable);
      assert.match(error.message, /boom/);
      if (status === 429) assert.equal(error.retry_after, 7);
      if (status === 402) assert.equal(error.checkout_url, "https://pay.test/x");
      if (status === 401) assert.equal(error.next_command, "jobspipe login");
    }));
}

test("a daily limit is not called retryable", () =>
  withApi(() => ({ status: 429, body: { error: "Daily search limit reached" } }), async (api) => {
    const result = await run(["jobs", "--title", "rust", "--agent"], { api });
    assert.equal(JSON.parse(result.stderr).error.retryable, false);
  }));

test("only a stack scan is told to try --mode render on a 502", () =>
  withApi(() => ({ status: 502, body: { error: "boom" } }), async (api) => {
    assert.doesNotMatch((await run(["jobs", "--title", "rust"], { api })).stderr, /--mode render/);
    assert.match((await run(["stack", "a.com"], { api })).stderr, /--mode render/);
  }));

test("a server that never answers times out", () =>
  withApi(() => null, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--timeout", "1", "--agent"], { api });
    assert.equal(result.code, 1);
    assert.equal(JSON.parse(result.stderr).error.code, "TIMEOUT");
  }));

test("no key exits 3 and points to login", async () => {
  const result = await run(["jobs", "--title", "rust", "--agent"], { key: null });
  assert.equal(result.code, 3);
  assert.equal(JSON.parse(result.stderr).error.next_command, "jobspipe login");
});

test("--version prints the version", async () => {
  assert.equal((await run(["--version"])).stdout.trim(), VERSION);
});

test("a command's --help shows that command's flags only", async () => {
  const { stdout, code } = await run(["salary", "--help"]);
  assert.equal(code, 0);
  assert.match(stdout, /jobspipe salary/);
  assert.match(stdout, /--occupation/);
  assert.doesNotMatch(stdout, /--exclude-title/);
});

const TWO_PAGES = (seen) =>
  seen.body.cursor
    ? { body: { data: [{ id: "c", description: "x" }], metadata: { next_cursor: null, credits_charged: 1 } } }
    : { body: { data: [{ id: "a", description: "abcdefgh" }, { id: "b", description: "x" }], metadata: { next_cursor: "n1", credits_charged: 2 } } };

test("--max-results follows the cursor and adds up the credits", () =>
  withApi(TWO_PAGES, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--max-results", "10"], { api });
    const out = JSON.parse(result.stdout);
    assert.deepEqual(out.data.map((job) => job.id), ["a", "b", "c"]);
    assert.equal(out.metadata.credits_charged, 3);
    assert.equal(api.requests[0].body.limit, 10);
    assert.deepEqual(api.requests[1].body, { job_title_or: ["rust"], limit: 8, cursor: "n1" });
  }));

test("--max-results keeps the pages it paid for when a later page fails", () =>
  withApi((seen) => (seen.body.cursor ? { status: 502, body: { error: "boom" } } : TWO_PAGES(seen)), async (api) => {
    const result = await run(["jobs", "--title", "rust", "--max-results", "10", "--agent"], { api });
    assert.equal(result.code, 5);
    assert.equal(JSON.parse(result.stdout).data.length, 2);
    assert.equal(JSON.parse(result.stdout).metadata.next_cursor, "n1");
    assert.equal(JSON.parse(result.stderr).error.code, "PARTIAL_RESULT");
  }));

test("--jsonl prints one record a line and --select keeps the named fields", () =>
  withApi(TWO_PAGES, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--jsonl", "--select", "id"], { api });
    assert.equal(result.stdout, '{"id":"a"}\n{"id":"b"}\n');
  }));

test("--max-chars shortens long text and says so", () =>
  withApi(TWO_PAGES, async (api) => {
    const out = JSON.parse((await run(["jobs", "--title", "rust", "--max-chars", "4"], { api })).stdout);
    assert.equal(out.data[0].description, "abcd…");
    assert.deepEqual(out.data[0].truncated_fields, ["description"]);
    assert.equal(out.data[1].truncated_fields, undefined);
  }));

test("-o writes a new file and refuses to replace one, before paying", () =>
  withApi(undefined, async (api) => {
    const home = tempHome();
    const args = ["jobs", "--title", "rust", "-o", "out.json"];
    assert.equal((await run(args, { api, home })).code, 0);
    assert.ok(existsSync(join(home, "out.json")));
    assert.equal((await run(args, { api, home })).code, 2);
    assert.equal(api.requests.length, 1);
  }));

test("the request names the CLI and the calling agent, unless tracking is off", () =>
  withApi(undefined, async (api) => {
    await run(["account"], { api, env: { CLAUDECODE: "1" } });
    await run(["account"], { api, env: { CLAUDECODE: "1", DO_NOT_TRACK: "1" } });
    assert.match(api.requests[0].headers["user-agent"], new RegExp(`^jobspipe-cli/${VERSION} \\(.*agent=claude-code\\)$`));
    assert.equal(api.requests[1].headers["user-agent"], "jobspipe-cli");
  }));

const TOO_FAST = { status: 429, body: { error: "Your plan allows 2 requests a second." }, headers: { "retry-after": "0.05" } };

test("a short rate limit is waited out, and the same request is sent again", () =>
  withApi((_seen, count) => (count < 3 ? TOO_FAST : { body: { data: [{ id: 1 }] } }), async (api) => {
    const result = await run(["jobs", "--title", "rust", "--limit", "1"], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(api.requests.length, 3);
    assert.equal(api.requests[2].raw, api.requests[0].raw);
  }));

test("paging carries on through a short rate limit", () =>
  withApi((_seen, count) => {
    if (count === 2) return TOO_FAST;
    return { body: { data: [{ id: count }], metadata: { next_cursor: "next", credits_charged: 1 } } };
  }, async (api) => {
    const result = await run(["jobs", "--title", "rust", "--limit", "1", "--max-results", "2"], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).data.map(({ id }) => id), [1, 3]);
  }));

test("a rate limit that never clears still ends with exit 4", () =>
  withApi(() => TOO_FAST, async (api) => {
    const result = await run(["account"], { api });
    assert.equal(result.code, 4);
    assert.equal(api.requests.length, 5);
  }));

for (const [name, reply] of [
  ["a long rate limit", { ...TOO_FAST, headers: { "retry-after": "60" } }],
  ["a daily limit", { ...TOO_FAST, body: { error: "Daily search limit reached" } }],
  ["a server error", { ...TOO_FAST, status: 500 }],
]) {
  test(`${name} is reported at once, not retried`, () =>
    withApi(() => reply, async (api) => {
      const result = await run(["account"], { api });
      assert.notEqual(result.code, 0);
      assert.equal(api.requests.length, 1);
    }));
}

test("every country code the API can hold is accepted, in either case", () =>
  withApi(undefined, async (api) => {
    const codes = ["us", "GB", "de", "XK", "TW", "HK", "PR", "GF", "BQ", "SS"];
    const result = await run(["jobs", ...codes.flatMap((code) => ["--country", code])], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body.job_country_code_or, codes.map((code) => code.toUpperCase()));
  }));

test("country codes in a JSON filter are sent as written", () =>
  withApi(undefined, async (api) => {
    const filter = { job_country_code_or: ["DE", "us"] };
    const result = await run(["jobs", JSON.stringify(filter)], { api });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(api.requests[0].body, filter);
  }));

test("an error message from the API cannot send escape codes to the terminal", () =>
  withApi(() => ({ status: 400, body: { error: "bad\u001b[2J\u001b]0;x\u0007 filter\u009b1m" } }), async (api) => {
    const { stderr } = await run(["account"], { api });
    assert.equal(stderr, "jobspipe: 400 bad filter\n");
  }));

function readOneLine(args, env) {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", `"$@" 2>"$ERRORS" | head -1; echo done`, "sh", process.execPath, BIN, ...args], { env });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", () => resolve(stdout));
  });
}

test("a reader that leaves early, such as head, ends the command quietly", () => {
  const data = Array.from({ length: 3000 }, (_, i) => ({ id: `${i}`, description: "x".repeat(500) }));
  return withApi(() => ({ body: { data } }), async (api) => {
    const home = tempHome();
    const errors = join(home, "errors");
    const env = { PATH: process.env.PATH, HOME: home, JOBSPIPE_BASE_URL: api.url, JOBSPIPE_API_KEY: "jp_live_test", ERRORS: errors };
    for (const extra of [["--jsonl"], [], ["--agent", "--full"]]) {
      assert.match(await readOneLine(["jobs", "--title", "x", ...extra], env), /done/);
      assert.equal(readFileSync(errors, "utf8"), "");
    }
  });
});
