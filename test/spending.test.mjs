import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wasSent } from "../lib/client.mjs";
import { AS_AGENT, BIN, PERSON, run, tempHome, withApi } from "./helpers.mjs";

const PAID = [
  ["jobs", "--title", "rust"],
  ["count", "--by", "country", "--title", "rust"],
  ["companies", "--title", "rust"],
  ["company", "9002"],
  ["changes", "9002", "--since", "2026-12-01"],
  ["salary", "--title", "rust", "--country", "DE"],
  ["layoffs", "--state", "CA"],
  ["stack", "stripe.com"],
  ["tech", "snowflake"],
  ["brief", "9002"],
];
const FREE = [["account"], ["plan", "senior rust jobs"], ["feedback", "wrong pay"]];

function pausedHome() {
  const home = tempHome();
  const dir = join(home, ".config", "jobspipe");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pause.json"), '{"id":"abc"}\n');
  return home;
}

const calls = (home) => {
  const path = join(home, ".config", "jobspipe", "activity.jsonl");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
};

for (const args of PAID) {
  test(`${args[0]} sends nothing while spending is paused`, () =>
    withApi(undefined, async (api) => {
      const { code, stderr } = await run(args, { api, home: pausedHome(), env: AS_AGENT });
      assert.equal(code, 4, stderr);
      assert.equal(JSON.parse(stderr).error.code, "SPENDING_PAUSED");
      assert.equal(api.requests.length, 0);
    }));
}

for (const args of FREE) {
  test(`${args[0]} still works while spending is paused`, () =>
    withApi(() => ({ body: {} }), async (api) => {
      const { code, stderr } = await run(args, { api, home: pausedHome() });
      assert.equal(code, 0, stderr);
      assert.equal(api.requests.length, 1);
    }));
}

test("a pause also stops the paid website lookup of a brief", () =>
  withApi(() => ({ body: { candidates: [] } }), async (api) => {
    const { code } = await run(["brief", "example.com"], { api, home: pausedHome() });
    assert.equal(code, 4);
    assert.deepEqual(api.requests.map(({ url }) => url.split("?")[0]), ["/v1/companies/suggest"]);
  }));

test("each call is kept for the live view, with who made it and what it cost", () =>
  withApi(() => ({ body: { data: [{ id: "1" }], metadata: { credits_charged: 1, credits_remaining: 9 } } }), async (api) => {
    const home = tempHome();
    await run(["jobs", "--title", "rust", "--limit", "1"], { api, home, env: AS_AGENT });
    const [{ time, ms, ...entry }] = calls(home);
    assert.ok(time && ms >= 0);
    assert.deepEqual(entry, { agent: "claude-code", command: "jobs", summary: "rust", rows: 1, credits: 1, remaining: 9 });
  }));

test("a brief is kept once, under the name of the company", () => {
  const page = { key: "9002", found: true, header: { name: "Stripe", open_jobs: 4 }, metadata: { credits_charged: 3, credits_remaining: 9 } };
  const respond = ({ url }) => ({ body: url.includes("suggest") ? { candidates: [{ key: "9002", name: "Stripe", jobs: 4 }] } : page });
  return withApi(respond, async (api) => {
    const home = tempHome();
    await run(["brief", "stripe"], { api, home });
    assert.deepEqual(calls(home).map(({ command, summary, credits }) => ({ command, summary, credits })), [{ command: "brief", summary: "Stripe", credits: 3 }]);
  });
});

test("live is listed in the help and says what it cannot see", async () => {
  assert.match((await run(["--help"])).stdout, /^ {2}live +watch the jobspipe calls/m);
  assert.match((await run(["live", "--help"])).stdout, /hosted MCP server do not show here/);
});

const LOST = [
  ["cut off after it began", { cut: '{"data":[' }, "CONNECTION_LOST"],
  ["dropped before the answer", { cut: null }, "CONNECTION_LOST"],
  ["answered with half the JSON", { body: '{"data":[{"id":"1"' }, "INVALID_RESPONSE"],
];
for (const [name, reply, code] of LOST) {
  test(`a paid call ${name} is reported and kept as maybe charged`, () =>
    withApi(() => reply, async (api) => {
      const home = tempHome();
      const result = await run(["jobs", "--title", "rust", "--limit", "4"], { api, home, env: AS_AGENT });
      assert.equal(result.code, 1);
      const { error } = JSON.parse(result.stderr);
      assert.equal(error.code, code);
      assert.equal(error.retryable, false);
      assert.match(error.message, /may still have been charged/);
      assert.doesNotMatch(error.message, /could not reach/);
      assert.equal(api.requests.length, 1);
      const [entry] = calls(home);
      assert.equal(entry.error, code);
      assert.equal(entry.max_credits, 4);
    }));
}

test("a free call that is cut off does not talk about a charge", () =>
  withApi(() => ({ cut: "{" }), async (api) => {
    const { error } = JSON.parse((await run(["account"], { api, env: AS_AGENT })).stderr);
    assert.doesNotMatch(error.message, /charged/);
    assert.equal(error.retryable, true);
  }));

test("a server that cannot be reached charged nothing, and says so as before", async () => {
  const home = tempHome();
  const { error } = JSON.parse((await run(["jobs", "--title", "rust"], { home, env: AS_AGENT })).stderr);
  assert.equal(error.code, "NETWORK_ERROR");
  assert.match(error.message, /could not reach/);
  assert.equal(error.retryable, true);
  assert.equal(calls(home)[0].max_credits, undefined);
});

function pageThenPause(home) {
  return ({ body }) => {
    if (body.cursor) return { body: { data: [{ id: "x" }], metadata: { next_cursor: null, credits_charged: 1 } } };
    mkdirSync(join(home, ".config", "jobspipe"), { recursive: true });
    writeFileSync(join(home, ".config", "jobspipe", "pause.json"), '{"id":"abc"}\n');
    return { body: { data: [1, 2, 3, 4, 5].map((id) => ({ id: `${id}` })), metadata: { next_cursor: "n1", credits_charged: 5, credits_remaining: 90 } } };
  };
}
const CONTINUE = "jobspipe jobs --title rust --cursor n1 --max-results 7";

test("a pause between pages says what was charged and asks only for the rows still missing", async () => {
  const home = tempHome();
  await withApi(pageThenPause(home), async (api) => {
    const result = await run(["jobs", "--title", "rust", "--max-results", "12"], { api, home, env: AS_AGENT });
    assert.equal(result.code, 5);
    const { error } = JSON.parse(result.stderr);
    assert.doesNotMatch(error.message, /nothing was/);
    assert.match(error.message, /5 rows.*5 credits/);
    assert.match(error.message, /paused spending.*ask the user/i);
    assert.ok(error.message.includes(CONTINUE), error.message);
    assert.equal(error.retryable, false);
    const answer = JSON.parse(result.stdout);
    assert.equal(answer.data.length, 5);
    assert.deepEqual(answer.next, [CONTINUE]);
    assert.equal(api.requests.length, 1);
  });
});

test("after a pause a person's --more asks only for the rows still missing", async () => {
  const home = tempHome();
  await withApi(pageThenPause(home), async (api) => {
    await run(["jobs", "--title", "rust", "--max-results", "12"], { api, home, ...PERSON });
    rmSync(join(home, ".config", "jobspipe", "pause.json"));
    await run(["jobs", "--more"], { api, home, ...PERSON });
    assert.deepEqual(api.requests[1].body, { job_title_or: ["rust"], limit: 7, cursor: "n1" });
  });
});

test("a page lost between pages keeps the rows, and is kept as maybe charged beside what was", () =>
  withApi(({ body }) => (body.cursor ? { cut: "{" } : { body: { data: [{ id: "1" }, { id: "2" }], metadata: { next_cursor: "n1", credits_charged: 2 } } }), async (api) => {
    const home = tempHome();
    const result = await run(["jobs", "--title", "rust", "--max-results", "10"], { api, home, env: AS_AGENT });
    assert.equal(result.code, 5);
    assert.match(JSON.parse(result.stderr).error.message, /2 credits.*may still have been charged/);
    const [entry] = calls(home);
    assert.equal(entry.credits, 2);
    assert.equal(entry.max_credits, 8);
  }));

for (const text of ["{half", "", "null", "[]", '{"id":5}']) {
  test(`a fresh pause file that holds ${JSON.stringify(text)} still stops paid calls`, () =>
    withApi(undefined, async (api) => {
      const home = pausedHome();
      writeFileSync(join(home, ".config", "jobspipe", "pause.json"), text);
      assert.equal((await run(["jobs", "--title", "rust"], { api, home })).code, 4);
      assert.equal((await run(["account"], { api, home })).code, 0);
      assert.equal(api.requests.length, 1);
    }));
}

const pagesThen = (reply) => ({ body }) => (body.cursor ? reply : { body: { data: [{ id: "1", job_title: "A" }, { id: "2", job_title: "B" }], metadata: { next_cursor: "n1", credits_charged: 2 } } });

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  test(`${signal} during a paid call is recorded, said and exits ${code}`, async () => {
    let child;
    const respond = () => void child.kill(signal);
    await withApi(respond, async (api) => {
      const home = tempHome();
      const result = await run(["stack", "acme.com"], { api, home, onStart: (started) => (child = started) });
      assert.equal(result.code, code);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /^jobspipe: .*may still have been charged.*up to 5 credits.*\n$/);
      const [entry, ...others] = calls(home);
      assert.deepEqual([entry.error, entry.max_credits, others.length], ["INTERRUPTED", 5, 0]);
    });
  });
}

test("stopping a search between pages keeps the rows that were paid for", async () => {
  for (const options of [{ env: AS_AGENT }, {}, PERSON]) {
    let child;
    const respond = (seen) => (seen.body.cursor ? void [child.kill("SIGINT"), child.kill("SIGTERM")] : pagesThen()(seen));
    await withApi(respond, async (api) => {
      const home = tempHome();
      const { code, stdout, stderr } = await run(["jobs", "--title", "rust", "--max-results", "10"], { api, home, ...options, onStart: (started) => (child = started) });
      assert.ok([130, 143].includes(code), `${code}`);
      assert.match(stderr, /2 rows.*2 credits.*may still have been charged.*--cursor n1 --max-results 8/);
      if (options.isTerminal) assert.match(stdout, /A[^]*B/);
      else {
        assert.equal(JSON.parse(stdout).data.length, 2);
        assert.equal(JSON.parse(stdout).metadata.next_cursor, "n1");
      }
      const [entry] = calls(home);
      assert.deepEqual([entry.credits, entry.max_credits, entry.error], [2, 8, "INTERRUPTED"]);
    });
  }
});

test("a reader that is stuck does not hold up the exit", async () => {
  let child;
  let stopped;
  const data = Array.from({ length: 400 }, (_, i) => ({ id: `${i}`, description: "x".repeat(2000) }));
  await withApi(({ body }) => (body.cursor ? void ((stopped = performance.now()), child.kill("SIGTERM")) : { body: { data, metadata: { next_cursor: "n1", credits_charged: 400 } } }), async (api) => {
    const home = tempHome();
    child = spawn(process.execPath, [BIN, "jobs", "--title", "x", "--max-results", "900"], { env: { PATH: process.env.PATH, HOME: home, JOBSPIPE_API_KEY: "jp_live_test", JOBSPIPE_BASE_URL: api.url } });
    const code = await new Promise((resolve) => child.on("exit", resolve));
    assert.equal(code, 143);
    assert.ok(performance.now() - stopped < 2500, `${performance.now() - stopped} ms`);
    assert.equal(calls(home)[0].error, "INTERRUPTED");
  });
});

for (const args of [["jobs", "--title", "rust", "--limit", "4"], ["count", "--by", "country", "--title", "rust"], ["companies", "--title", "rust", "--limit", "2"], ["stack", "acme.com"], ["company", "9002"], ["layoffs"], ["salary", "--title", "x"]]) {
  test(`a 5xx of ${args[0]} is free only when it is the API's own answer`, async () => {
    for (const status of [500, 502, 503, 504]) {
      await withApi(() => ({ status, body: { error: "timed out" } }), async (api) => {
        const home = tempHome();
        const { error } = JSON.parse((await run(args, { api, home, env: AS_AGENT })).stderr);
        assert.equal(error.retryable, true);
        assert.doesNotMatch(error.message, /charged/);
        assert.equal(calls(home)[0].max_credits, undefined);
      });
    }
    for (const [status, body] of [[502, "<html>bad gateway</html>"], [504, ""], [520, "error code: 520"], [524, '{"title":"A timeout occurred"}'], [524, '{"error":"from a proxy"}']]) {
      await withApi(() => ({ status, body }), async (api) => {
        const home = tempHome();
        const { error } = JSON.parse((await run(args, { api, home, env: AS_AGENT })).stderr);
        assert.equal(error.code, "SERVER_ERROR");
        assert.equal(error.retryable, false);
        assert.match(error.message, /may still have been charged/);
        assert.doesNotMatch(error.message, /retry/);
        assert.ok(calls(home)[0].max_credits > 0);
      });
    }
  });
}

test("a 5xx of a free call can always be tried again", () =>
  withApi(() => ({ status: 520, body: "x" }), async (api) => {
    const { error } = JSON.parse((await run(["account"], { api, env: AS_AGENT })).stderr);
    assert.equal(error.retryable, true);
    assert.doesNotMatch(error.message, /charged/);
  }));

for (const body of ["{}", "null", "[]", '{"data":{}}', "7"]) {
  test(`a page that is ${body} halfway is a partial result with the last cursor`, () =>
    withApi(pagesThen({ body }), async (api) => {
      const home = tempHome();
      const { code, stdout, stderr } = await run(["jobs", "--title", "rust", "--max-results", "10"], { api, home });
      assert.equal(code, 5, stderr);
      assert.equal(JSON.parse(stdout).data.length, 2);
      assert.equal(JSON.parse(stdout).metadata.next_cursor, "n1");
      assert.match(stderr, /may still have been charged.*--cursor n1 --max-results 8/);
      assert.deepEqual([calls(home)[0].credits, calls(home)[0].max_credits], [2, 8]);
    }));
}

const UNPRICED = ({ body }) => ({ body: { data: [{ id: "1" }, { id: "2" }], metadata: { next_cursor: body?.cursor ? null : "n1", credits_remaining: 9 } } });

test("a price the API left out is shown as up to the most it can be, never as nothing", () =>
  withApi(UNPRICED, async (api) => {
    const home = tempHome();
    const paged = JSON.parse((await run(["jobs", "--title", "x", "--max-results", "6"], { api, home, env: AS_AGENT })).stdout);
    assert.match(paged.summary, /up to 6 credits spent/i);
    assert.equal(paged.metadata.credits_charged, undefined);
    assert.equal(paged.metadata.credits_charged_up_to, 6);
    assert.deepEqual([calls(home)[0].credits, calls(home)[0].max_credits], [undefined, 6]);
    const single = JSON.parse((await run(["jobs", "--title", "x", "--limit", "3"], { api, home, env: AS_AGENT })).stdout);
    assert.match(single.summary, /up to 3 credits spent/i);
    assert.match((await run(["count", "--by", "country"], { api, home, ...PERSON })).stdout, /up to 5 credits spent/i);
    const piped = JSON.parse((await run(["jobs", "--title", "x", "--max-results", "6"], { api, home })).stdout);
    assert.equal(piped.metadata.credits_charged, undefined);
    assert.equal(piped.metadata.credits_charged_up_to, 6);
    assert.doesNotMatch(JSON.parse((await run(["account"], { api, home, env: AS_AGENT })).stdout).summary, /up to/);
  }));

test("a price that is known keeps its place in the piped metadata", () =>
  withApi(({ body }) => (body.job_title_or[0] === "cut" && body.cursor ? { status: 500, body: { error: "boom" } } : { body: { data: [{ id: "1" }], metadata: { next_cursor: "n1", credits_charged: 1, credits_remaining: 9 } } }), async (api) => {
    const keys = async (title) => Object.keys(JSON.parse((await run(["jobs", "--title", title, "--max-results", "2"], { api })).stdout).metadata);
    assert.deepEqual(await keys("fine"), ["next_cursor", "credits_charged", "credits_remaining"]);
    assert.deepEqual(await keys("cut"), ["credits_charged", "next_cursor"]);
  }));

test("one page with no price among others makes the total an upper limit", () =>
  withApi(({ body }) => (body.cursor ? UNPRICED({ body }) : pagesThen()({ body })), async (api) => {
    const home = tempHome();
    const { summary } = JSON.parse((await run(["jobs", "--title", "x", "--max-results", "5"], { api, home, env: AS_AGENT })).stdout);
    assert.match(summary, /up to 5 credits spent/i);
    assert.deepEqual([calls(home)[0].credits, calls(home)[0].max_credits], [2, 3]);
  }));

test("a partial result with no price says up to how much", () =>
  withApi(({ body }) => (body.cursor ? { status: 500, body: { error: "boom" } } : UNPRICED({ body })), async (api) => {
    const { stderr } = await run(["jobs", "--title", "x", "--max-results", "6"], { api });
    assert.match(stderr, /2 rows, which cost up to 6 credits/);
  }));

const OUT = [["jobs", "--title", "x"], ["count", "--by", "country"], ["companies", "--title", "x"], ["company", "9002"], ["changes", "9002", "--since", "2026-12-01"], ["salary", "--title", "x"], ["layoffs"], ["stack", "acme.com"], ["tech", "dbt"], ["brief", "9002"], ["plan", "x"], ["account"], ["feedback", "x"]];
test("-o into a folder that is missing or read-only is refused before anything is sent", { skip: process.platform === "win32" || process.getuid() === 0 }, () =>
  withApi(undefined, async (api) => {
    const home = tempHome();
    mkdirSync(join(home, "locked"), { mode: 0o500 });
    writeFileSync(join(home, "plain"), "");
    for (const args of OUT) {
      for (const file of ["nodir/x.json", "locked/x.json", "plain/x.json", "."]) {
        const { code, stderr } = await run([...args, "-o", file], { api, home });
        assert.equal(code, 2, `${args} ${file} ${stderr}`);
        assert.match(stderr, /Nothing was sent|already exists/);
      }
    }
    assert.equal(api.requests.length, 0);
    assert.equal((await run(["jobs", "--title", "x", "-o", "fine.json"], { api, home })).code, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(home, "fine.json"), "utf8")), { data: [] });
  }));

test("an answer that cannot be written after all goes to stdout, with a failing exit", async () => {
  for (const args of [["count", "--by", "country"], ["brief", "9002"]]) {
    const home = tempHome();
    mkdirSync(join(home, "gone"));
    await withApi(() => (rmSync(join(home, "gone"), { recursive: true }), { body: { data: [{ paid: 1 }], metadata: { credits_charged: 5 } } }), async (api) => {
      const { code, stdout, stderr } = await run([...args, "-o", "gone/x.json"], { api, home });
      assert.equal(code, 1);
      assert.deepEqual(JSON.parse(stdout).data, [{ paid: 1 }]);
      assert.match(stderr, /could not write gone\/x\.json.*stdout/);
    });
  }
});

test("a --timeout no timer can hold is refused with the longest one", () =>
  withApi(undefined, async (api) => {
    const { code, stderr } = await run(["jobs", "--title", "x", "--timeout", "2147484"], { api });
    assert.equal(code, 2);
    assert.match(stderr, /--timeout.*2147483/);
    assert.equal(api.requests.length, 0);
    assert.equal((await run(["jobs", "--title", "x", "--timeout", "2147483"], { api })).code, 0);
  }));

test("only a failure before the request left counts as not sent", () => {
  const failed = (code, more = {}) => wasSent(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code }, more) }));
  for (const code of ["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "ERR_SSL_WRONG_VERSION_NUMBER", "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE", "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]) assert.equal(failed(code), false, code);
  for (const code of ["ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC", "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR", "ERR_SSL_UNEXPECTED_EOF_WHILE_READING", "ECONNRESET", "UND_ERR_SOCKET"]) assert.equal(failed(code), true, code);
});
