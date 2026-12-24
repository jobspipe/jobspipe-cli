import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ANSWERS, ARGS, job, jobsPage } from "./fixtures.mjs";
import { AS_AGENT, PERSON, PERSON_ELSEWHERE, run, tempHome, withApi } from "./helpers.mjs";

const FILE = ".config/jobspipe/last-result.json";
const agent = { env: AS_AGENT };
const TITLE = ["jobs", "--title", "rust"];
const savedIn = (home) => JSON.parse(readFileSync(join(home, FILE), "utf8"));

function browserIn(home) {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${home}/opened"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return { PATH: `${bin}:${process.env.PATH}` };
}

async function opened(home) {
  for (let i = 0; i < 60; i += 1) {
    if (existsSync(join(home, "opened"))) return readFileSync(join(home, "opened"), "utf8");
    await sleep(50);
  }
  return "";
}

async function search(home, body = jobsPage(3), args = ARGS.jobs) {
  await withApi(() => ({ body }), async (api) => {
    const result = await run(args, { api, home, ...PERSON });
    assert.equal(result.code, 0, result.stderr);
  });
}

test("open N opens that row of the last result in the browser", async () => {
  const home = tempHome();
  await search(home);
  const result = await run(["open", "2"], { home, env: browserIn(home), key: null });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await opened(home), `${job(2).url}\n`);
});

test("a link is handed over as one argument, never read by a shell", async () => {
  const home = tempHome();
  const url = "https://evil.test/?a=1&b=$(touch${IFS}pwned);`id`'\"";
  await search(home, { ...jobsPage(1), data: [job(1, { url })] });
  await run(["open", "1"], { home, env: browserIn(home) });
  assert.equal(await opened(home), `${new URL(url).href}\n`);
  assert.ok(!existsSync(join(home, "pwned")));
});

for (const url of ["javascript:alert(1)", "file:///etc/passwd", "--help", "", null]) {
  test(`open refuses the link ${JSON.stringify(url)}`, async () => {
    const home = tempHome();
    await search(home, { ...jobsPage(1), data: [job(1, { url, source_url: null })] });
    const result = await run(["open", "1"], { home, env: browserIn(home) });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /row 1 has no web link/i);
    await sleep(200);
    assert.ok(!existsSync(join(home, "opened")));
  });
}

test("open --no-open prints the link, and an agent gets it as JSON", async () => {
  const home = tempHome();
  await search(home);
  const plain = await run(["open", "1", "--no-open"], { home, env: browserIn(home) });
  assert.equal(JSON.parse(plain.stdout).url, job(1).url);
  const { stdout } = await run(["open", "3", "--no-open"], { home, ...agent });
  assert.deepEqual(JSON.parse(stdout).data, [{ url: job(3).url }]);
  assert.ok(!existsSync(join(home, "opened")));
});

const BAD_ROWS = [
  [["open"], /which row/i],
  [["open", "0"], /1 to 3/],
  [["open", "4"], /1 to 3/],
  [["open", "two"], /1 to 3/],
  [["open", "1", "2"], /unexpected argument/],
];
for (const [args, message] of BAD_ROWS) {
  test(`${args.join(" ")} is refused and says which rows there are`, async () => {
    const home = tempHome();
    await search(home);
    const result = await run(args, { home });
    assert.equal(result.code, 2);
    assert.match(result.stderr, message);
  });
}

test("with no saved result, open and --more say why and what to run", async () => {
  for (const args of [["open", "1"], ["jobs", "--more"]]) {
    const result = await run(args, PERSON);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /no saved result.*terminal.*jobspipe jobs --title/);
    assert.match((await run(args, { ...PERSON, env: { JOBSPIPE_NO_HISTORY: "1" } })).stderr, /JOBSPIPE_NO_HISTORY is set/);
  }
});

test("a damaged file is the same as no last result", async () => {
  const home = tempHome();
  mkdirSync(join(home, ".config/jobspipe"), { recursive: true });
  for (const text of ["{", "[]", "null", '{"rows":5}', '{"rows":[null]}']) {
    writeFileSync(join(home, FILE), text);
    const result = await run(["open", "1"], { home });
    assert.notEqual(result.code, 0);
    assert.doesNotMatch(result.stderr, /undefined|TypeError|Cannot read/);
  }
});

test("the file is private and holds only links, titles and the search to continue", async () => {
  const home = tempHome();
  await search(home);
  assert.equal(statSync(join(home, FILE)).mode & 0o777, 0o600);
  const text = readFileSync(join(home, FILE), "utf8");
  assert.doesNotMatch(text, /jp_live_test|We are looking|credits/);
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ["command", "more", "rows", "shell"]);
});

test("a result that cannot be saved is still printed, and nothing that needs the file is suggested", async () => {
  const home = tempHome();
  writeFileSync(join(home, ".config"), "in the way");
  await withApi(() => ({ body: jobsPage(2) }), async (api) => {
    const result = await run(ARGS.jobs, { api, home, ...PERSON });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /^jobspipe: .*could not be saved.*\n$/);
    assert.match(result.stdout, /2 jobs/);
    assert.match(result.stdout, /Next +jobspipe jobs --title "data engineer" --limit 5 --cursor eyJvIjo1fQ\n/);
    assert.doesNotMatch(result.stdout, /jobspipe open|--more/);
  });
});

const PAGES = ({ body }) => {
  if (!body.cursor) return { body: jobsPage(2, { next_cursor: "n1" }) };
  const data = body.cursor === "n1" ? [job(3), job(4)] : [];
  return { body: { data, metadata: { next_cursor: body.cursor === "n1" ? "n2" : null, credits_charged: data.length, credits_remaining: 7 } } };
};

test("--more reads the next page of the same search, and row numbers carry on", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(["jobs", "--title", "rust", "--limit", "2", "--offset", "4"], { api, home, ...PERSON });
    const second = await run(["jobs", "--more"], { api, home, ...PERSON });
    assert.deepEqual(api.requests[1].body, { job_title_or: ["rust"], limit: 2, cursor: "n1" });
    assert.match(second.stdout, /Jobs 3 to 4, more available\. 2 credits spent/);
    assert.match(second.stdout, /Next +jobspipe jobs --more +jobspipe open 3/);
    for (const [row, i] of [["1", 1], ["4", 4]]) {
      assert.equal(JSON.parse((await run(["open", row, "--no-open"], { home })).stdout).url, job(i).url);
    }
    const third = await run(["jobs", "--more"], { api, home, ...PERSON });
    assert.equal(api.requests[2].body.cursor, "n2");
    assert.match(third.stdout, /No more jobs/);
    const fourth = await run(["jobs", "--more"], { api, home, ...PERSON });
    assert.equal(fourth.code, 2);
    assert.match(fourth.stderr, /no more jobs/i);
    assert.equal(api.requests.length, 3);
  }));

test("--more keeps the credit checks, and takes a new page size but no new filter", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run([...TITLE, "--limit", "2"], { api, home, ...PERSON });
    assert.match((await run(["jobs", "--more", "--limit", "9", "--dry-run"], { api, home, ...PERSON })).stdout, /at most 9 credits/);
    assert.equal((await run(["jobs", "--more", "--max-credits", "1"], { api, home, ...PERSON })).code, 4);
    for (const extra of [["--title", "go"], ["--cursor", "x"], ['{"remote":true}']]) {
      const refused = await run(["jobs", "--more", ...extra], { api, home, ...PERSON });
      assert.equal(refused.code, 2);
      assert.match(refused.stderr, /--more/);
    }
    assert.equal(api.requests.length, 1);
  }));

test("a failed --more leaves the page to be tried again", () =>
  withApi((seen, count) => (count === 2 ? { status: 502, body: { error: "boom" } } : PAGES(seen)), async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    assert.equal((await run(["jobs", "--more"], { api, home, ...PERSON })).code, 1);
    assert.equal((await run(["jobs", "--more"], { api, home, ...PERSON })).code, 0);
    assert.equal(api.requests[2].body.cursor, "n1");
  }));

test("an agent never touches the saved result of a person", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    for (const options of [agent, {}]) await run(["jobs", "--title", "go"], { api, home, ...options });
    assert.ok(!existsSync(join(home, FILE)));
    await run(TITLE, { api, home, ...PERSON });
    const before = readFileSync(join(home, FILE), "utf8");
    for (const [args, options] of [[TITLE, agent], [[...TITLE, "--agent"], PERSON], [[...TITLE, "--json"], agent], [["tech", "dbt"], agent], [["count", "--by", "country"], {}]]) await run(args, { api, home, ...options });
    assert.equal(readFileSync(join(home, FILE), "utf8"), before);
  }));

test("an agent gets the whole next command, and --more is refused with what to do instead", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    const { next } = JSON.parse((await run([...TITLE, "--limit", "2"], { api, home, ...agent })).stdout);
    assert.deepEqual(next, ["jobspipe jobs --title rust --limit 2 --cursor n1"]);
    for (const [args, options] of [[["jobs", "--more"], agent], [["jobs", "--more", "--agent"], PERSON], [["jobs", "--more", "--json"], agent], [["jobs", "--more", "--dry-run"], agent]]) {
      const refused = await run(args, { api, home, ...options });
      assert.equal(refused.code, 2, args.join(" "));
      assert.match(refused.stderr, /--cursor.*next/);
    }
    assert.equal(api.requests.length, 2);
  }));

test("--more in another shell is refused for free, with the full command to run", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run([...TITLE, "--description", "a  b", "--limit", "2"], { api, home, ...PERSON });
    const refused = await run(["jobs", "--more", "--max-results", "3", "--max-credits", "5"], { api, home, ...PERSON_ELSEWHERE });
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /another shell/);
    assert.ok(refused.stderr.split("\n").includes('  jobspipe jobs --title rust --description "a  b" --limit 2 --cursor n1 --max-results 3 --max-credits 5'), refused.stderr);
    assert.equal(api.requests.length, 1);
    assert.match((await run(["open", "1", "--no-open"], { home, ...PERSON_ELSEWHERE })).stdout, new RegExp(job(1).url));
    assert.equal((await run(["jobs", "--more"], { api, home, ...PERSON })).code, 0);
  }));

test("--more into a pipe in the same shell works, and says that the saved place did not move", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    const piped = await run(["jobs", "--more", "--json"], { api, home, ...PERSON });
    assert.equal(JSON.parse(piped.stdout).data.length, 2);
    assert.match(piped.stderr, /--more.*same page again/);
    assert.match(piped.stderr, /--cursor n2/);
    assert.equal(savedIn(home).more.cursor, "n1");
  }));

test("JOBSPIPE_NO_HISTORY keeps nothing, and does not use what was kept before", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    const off = { ...PERSON, env: { JOBSPIPE_NO_HISTORY: "1" } };
    const { stdout } = await run(TITLE, { api, home, ...off });
    assert.ok(!existsSync(join(home, ".config/jobspipe")));
    assert.match(stdout, /Next +jobspipe jobs --title rust --cursor n1\n/);
    await run(TITLE, { api, home, ...PERSON });
    for (const args of [["open", "1", "--no-open"], ["jobs", "--more"]]) assert.match((await run(args, { api, home, ...off })).stderr, /JOBSPIPE_NO_HISTORY/);
    assert.equal(api.requests.length, 2);
  }));

test("live --clear removes the saved result too", async () => {
  const home = tempHome();
  await search(home);
  assert.match((await run(["live", "--clear"], { home })).stdout, /last result/);
  assert.ok(!existsSync(join(home, FILE)));
});

test("keys and email addresses in a title are masked in the saved result", async () => {
  const home = tempHome();
  await search(home, { ...jobsPage(1), data: [job(1, { job_title: "Dev, write to ann@acme.com", company: "jp_live_abcdef123456" })] });
  assert.equal(savedIn(home).rows[0].label, "Dev, write to [email] at [secret]");
});

test("a search that holds a key is not saved, and --more says so", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    const { stdout } = await run(["jobs", "--description", "jp_live_abcdef123456"], { api, home, ...PERSON });
    assert.match(stdout, /Next +jobspipe jobs --description jp_live_abcdef123456 --cursor n1 +|Next +jobspipe jobs --description jp_live_abcdef123456 --cursor n1\n/);
    assert.doesNotMatch(readFileSync(join(home, FILE), "utf8"), /jp_live/);
    const refused = await run(["jobs", "--more"], { api, home, ...PERSON });
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /looked like a key/);
    assert.equal(api.requests.length, 1);
  }));

test("a look at the account or a count does not replace the last result, a new list does", async () => {
  const home = tempHome();
  const url = async (row) => JSON.parse((await run(["open", row, "--no-open"], { home })).stdout).url;
  await search(home);
  await search(home, ANSWERS.account, ARGS.account);
  await search(home, ANSWERS.count, ARGS.count);
  assert.equal(await url("1"), job(1).url);
  await search(home, ANSWERS.companies, ARGS.companies);
  assert.equal(await url("1"), "https://c9002.example/");
  await search(home, ANSWERS.tech, ARGS.tech);
  assert.equal(await url("1"), "https://contoso.example/");
  await search(home, ANSWERS.layoffs, ARGS.layoffs);
  assert.equal(await url("1"), "https://northwind.example/");
  await search(home, ANSWERS.stack, ARGS.stack);
  assert.equal(await url("1"), "https://react.dev/");
});

test("a list with no rows leaves nothing to open", async () => {
  const home = tempHome();
  await search(home);
  await search(home, { data: [], metadata: { next_cursor: null } });
  const result = await run(["open", "1"], { home });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /last result has no rows/);
});

const NEWER = [
  ["piped", TITLE, {}],
  ["with --json", [...TITLE, "--json"], PERSON],
  ["that failed", ["jobs", "--title", "broken"], PERSON],
  ["over --max-credits", [...TITLE, "--max-credits", "1"], PERSON],
  ["refused for a misspelled value", [...TITLE, "--seniority", "snr"], PERSON],
  ["with no history", TITLE, { ...PERSON, env: { JOBSPIPE_NO_HISTORY: "1" } }],
  ["piped from a function or script of the shell", TITLE, { isOtherShell: true }],
];
for (const [name, args, options] of NEWER) {
  test(`a newer jobs search ${name} ends the place of the older one`, () =>
    withApi((seen) => (seen.body.job_title_or?.[0] === "broken" ? { status: 500, body: { error: "boom" } } : PAGES(seen)), async (api) => {
      const home = tempHome();
      await run(["jobs", "--title", "go"], { api, home, ...PERSON });
      await run(args, { api, home, ...options });
      const sent = api.requests.length;
      const more = await run(["jobs", "--more"], { api, home, ...PERSON });
      assert.equal(more.code, 2);
      assert.match(more.stderr, /no saved result/);
      assert.equal(api.requests.length, sent);
      assert.equal((await run(["open", "1", "--no-open"], { home })).code, 0);
    }));
}

test("a preview and another shell's piped search leave the place alone", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    writeFileSync(join(home, FILE), JSON.stringify({ ...savedIn(home), shell: 999_999 }));
    await run(TITLE, { api, home });
    assert.equal(savedIn(home).more.cursor, "n1");
    writeFileSync(join(home, FILE), JSON.stringify({ ...savedIn(home), shell: process.pid }));
    await run([...TITLE, "--dry-run"], { api, home });
    assert.equal(savedIn(home).more.cursor, "n1");
  }));

test("a place that cannot be cleared or saved is reported", { skip: process.platform === "win32" || process.getuid() === 0 }, () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    chmodSync(join(home, ".config/jobspipe"), 0o500);
    for (const options of [{}, PERSON]) {
      const { code, stderr } = await run(["jobs", "--title", "go"], { api, home, ...options });
      assert.equal(code, 0);
      assert.match(stderr, /^jobspipe: .*--more.*older search.*\n$/);
    }
    chmodSync(join(home, ".config/jobspipe"), 0o700);
  }));

test("a saved search with no filter or a broken page is refused without sending", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(TITLE, { api, home, ...PERSON });
    const saved = savedIn(home);
    for (const more of [{}, { cursor: "4" }, { cursor: "4", limit: 5 }, { cursor: "4", job_title_or: [] }, { job_title_or: ["x"] }, { job_title_or: ["x"], cursor: 4 }, { job_title_or: ["x"], cursor: "4", limit: "900" }, { job_title_or: ["x"], cursor: "4", limit: -1 }]) {
      writeFileSync(join(home, FILE), JSON.stringify({ ...saved, more }));
      const { code, stderr } = await run(["jobs", "--more"], { api, home, ...PERSON });
      assert.equal(code, 2, JSON.stringify(more));
      assert.match(stderr, /damaged/);
    }
    assert.equal(api.requests.length, 1);
  }));

test("--more still continues a search made with --latest", () =>
  withApi(PAGES, async (api) => {
    const home = tempHome();
    await run(["jobs", "--latest"], { api, home, ...PERSON });
    assert.equal((await run(["jobs", "--more"], { api, home, ...PERSON })).code, 0);
    assert.deepEqual(api.requests[1].body, { cursor: "n1" });
  }));
