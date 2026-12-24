import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { agentText, briefCommand, briefLines, buildBrief, displayWidth, openCommand, viewLines } from "../lib/brief.mjs";
import { configDir } from "../lib/files.mjs";
import { parseArgs } from "../lib/args.mjs";
import { tempHome, withApi } from "./helpers.mjs";

const sample = (n, thin = false) => ({ n, thin });
const NEW_BY_WEEK = [0, 3, 8, 12, 20, 24, 22, 31, 30, 36, 41, 48, 52, 60];

function page(over = {}) {
  return {
    key: "9002",
    found: true,
    header: { key: "9002", kind: "company", name: "Stripe", domain: "stripe.com", website: "https://stripe.com", industry: "Financial Services", hq_country: "US", hq_city: "San Francisco", employee_count: 8500, open_jobs: 412, total_jobs: 2210, countries: 18, last_posted: "2026-12-23 06:40:00", description: "Payments." },
    trends: {
      history_since: "2026-08-03",
      share_index: { weeks: NEW_BY_WEEK.map((company_new, i) => ({ week: `2026-09-${String(i + 1).padStart(2, "0")}`, company_new, share_index: 100 })), recent_vs_prior: 4, sample: sample(387), caveat: "c" },
      momentum: { industry: "62", company_growth: 1.18, industry_growth: 0.96, relative_momentum_pct: 22.9, percentile: 82, peers: 1140, sample: sample(170), caveat: "c" },
      function_mix: {
        functions: [["Engineering", 171], ["Sales", 88], ["Operations", 30], ["Legal", 9], ["Design", 4], ["Product", 0]].map(([job_function, recent]) => ({ job_function, recent, prior: 10, share_recent: 1, share_prior: 1, delta_pp: 0, market_share_recent: 1, market_delta_pp: 0, relative_delta_pp: 0 })),
        labelled_recent: 302, labelled_prior: 60, sample: sample(302), caveat: "c",
      },
    },
    tech_changes: {
      observed_days: 140,
      new_technologies: ["Rust", "Kafka", "Snowflake"].map((name) => ({ slug: name.toLowerCase(), name, category: "x", logo: null, first_seen: "2026-12-01", jobs: 4, required_jobs: 1, title_jobs: 0 })),
      trends: [], possibly_replaced: [], sample: sample(90), caveat: "c",
    },
    layoffs: { notices: [], last_12_months: { notices: 0, employees: 0 }, caveat: "c" },
    metadata: { sections: ["header", "trends", "tech_changes", "layoffs"], generated_at: "2026-12-24T12:00:00.000Z", credits_charged: 3, companies_already_paid: 0, credits_remaining: 51170 },
    ...over,
  };
}

const COMPANY = { key: "9002", name: "Stripe", domain: "stripe.com", jobs: 412, credits: 0 };
const PLAIN = { color: false, trueColor: false, ascii: false };
const show = (over, cols = 80, style = PLAIN) => briefLines(buildBrief(page(over), COMPANY), { cols, style }).join("\n");

test("the brief states each figure with its period", () => {
  const text = show();
  assert.match(text, /Stripe {2}stripe\.com .*hiring ▲ 18%/);
  assert.match(text, /Financial Services, San Francisco, US .*4 weeks vs 4 before/);
  assert.match(text, /Open roles +412 in 18 countries/);
  assert.match(text, /New each week +\S{12} {2}12 weeks/);
  assert.match(text, /New roles by function, last 4 weeks/);
  assert.match(text, /Engineering +█+ +171/);
  assert.match(text, /New in 30 days +Rust, Kafka, Snowflake/);
  assert.match(text, /US layoffs +no US notices found/);
  assert.match(text, /3 credits spent, 51,170 left/);
  assert.doesNotMatch(text, /Product/);
});

test("no hiring change is claimed when there is too little history", () => {
  const { trends } = page();
  const text = show({ trends: { ...trends, momentum: { ...trends.momentum, company_growth: null } } });
  assert.doesNotMatch(text, /hiring|vs 4 before|%/);
  assert.match(text, /Open roles +412/);
});

test("new technology is not claimed before there is enough history", () => {
  const early = { ...page().tech_changes, observed_days: 20, new_technologies: [] };
  assert.match(show({ tech_changes: early }), /New in 30 days +too little history to say/);
  assert.match(show({ tech_changes: { ...early, observed_days: 90 } }), /New in 30 days +no new technology/);
  assert.match(show({ tech_changes: null }), /New in 30 days +too little history to say/);
});

test("layoffs are only ever US notices", () => {
  const notice = { id: "1", notice_date: "2026-10-14", effective_date: null, state: "CA", city: null, employees: 142, kind: "layoff" };
  assert.match(show({ layoffs: { notices: [notice], last_12_months: { notices: 1, employees: 142 } } }), /1 US notice in 12 months, 142 people/);
  assert.match(show({ layoffs: { notices: [notice, notice], last_12_months: { notices: 2, employees: 0 } } }), /2 US notices in 12 months$/m);
  assert.match(show({ layoffs: { notices: [{ ...notice, notice_date: "2024-01-05" }], last_12_months: { notices: 0, employees: 0 } } }), /none in 12 months, last US notice 2024-01-05/);
  assert.match(show({ layoffs: null }), /no US notices found/);
});

test("a section that failed is named and the rest is shown", () => {
  const { metadata } = page();
  const text = show({ layoffs: null, trends: null, metadata: { ...metadata, failed: ["layoffs", "trends"] } });
  assert.match(text, /US layoffs +could not be read/);
  assert.match(text, /New each week +could not be read/);
  assert.match(text, /Open roles +412/);
  assert.doesNotMatch(text, /no US notices/);
});

test("a failed header falls back to what the lookup said", () => {
  const { metadata } = page();
  const text = show({ header: null, metadata: { ...metadata, failed: ["header"] } });
  assert.match(text, /Stripe {2}stripe\.com/);
  assert.match(text, /Open roles +412/);
});

test("every width is respected, with the logo from 80 columns", () => {
  const long = { ...page().header, name: "株式会社とても長い会社名のテスト".repeat(3), industry: "Long ".repeat(30) };
  for (const cols of [30, 60, 80, 100, 200]) {
    for (const over of [{}, { header: long }]) {
      for (const line of briefLines(buildBrief(page(over), COMPANY), { cols, style: { color: true, trueColor: true, ascii: false } })) {
        assert.ok(displayWidth(line) < cols, `${cols}: ${displayWidth(line)}`);
      }
    }
  }
  const withLogo = (cols) => /▀/.test(briefLines(buildBrief(page(), COMPANY), { cols, style: { color: true, trueColor: true, ascii: false } }).join(""));
  assert.equal(withLogo(80), true);
  assert.equal(withLogo(79), false);
  assert.match(show(), /^ {2}Stripe/m);
});

test("without colour or unicode it is plain ASCII", () => {
  assert.doesNotMatch(show(), /\x1b/);
  assert.match(show({}, 80, { ...PLAIN, ascii: true }), /^[\x20-\x7e\n]*$/);
});

test("text from the API cannot drive the terminal", () => {
  const evil = "\x1b[2J\x1b]0;x\x07\u202eEvil\r\n";
  const { header, trends, tech_changes, metadata } = page();
  const text = show({
    header: { ...header, name: evil, industry: evil, hq_city: evil, domain: evil, website: "javascript:alert(1)" },
    trends: { ...trends, function_mix: { ...trends.function_mix, functions: [{ job_function: evil, recent: 3 }] } },
    tech_changes: { ...tech_changes, new_technologies: [{ slug: evil, name: evil }] },
    metadata,
  });
  assert.doesNotMatch(text, /[\x1b\x07\r\u202e]/);
  assert.match(text, /Evil/);
});

test("the agent answer has the summary on its first line and no decoration", () => {
  const text = agentText(page(), COMPANY, {});
  const [first] = text.split("\n");
  assert.equal(first, '{"summary":"Stripe (stripe.com) has 412 open roles. New roles are up 18%, last 4 full weeks against the 4 before. No US layoff notices found. 3 credits spent, 51170 left","data":{');
  const { data, next, metadata } = JSON.parse(text);
  assert.equal(data.header.open_jobs, 412);
  assert.equal(data.header.description, undefined);
  assert.equal(data.trends.momentum.company_growth, 1.18);
  assert.deepEqual(data.trends.function_mix.functions[0], { job_function: "Engineering", recent: 171, prior: 10 });
  assert.deepEqual(data.tech_changes.new_technologies[0], { slug: "rust", name: "Rust", first_seen: "2026-12-01", jobs: 4 });
  assert.deepEqual(data.layoffs, { last_12_months: { notices: 0, employees: 0 } });
  assert.deepEqual(metadata, { credits_charged: 3, credits_remaining: 51170 });
  assert.equal(next[0], `jobspipe jobs '{"company_key_or":["9002"]}' --max-results 10`);
  assert.ok(next.includes("jobspipe stack stripe.com"));
  assert.doesNotMatch(text, /[▀▁█▲\x1b]/);
  assert.ok(text.length < 1800, `${text.length}`);
});

test("the agent answer names what failed, and --full and --select widen it", () => {
  const { metadata } = page();
  const failed = JSON.parse(agentText(page({ layoffs: null, metadata: { ...metadata, failed: ["layoffs"] } }), COMPANY, {}));
  assert.match(failed.summary, /Missing: layoffs/);
  assert.doesNotMatch(failed.summary, /No US layoff/);
  assert.deepEqual(failed.metadata.failed, ["layoffs"]);
  assert.equal(JSON.parse(agentText(page(), COMPANY, { full: [true] })).data.header.description, "Payments.");
  assert.deepEqual(Object.keys(JSON.parse(agentText(page(), COMPANY, { select: ["key,layoffs"] })).data), ["key", "layoffs"]);
});

test("a site opens without a shell, and only over http", () => {
  assert.deepEqual(openCommand("https://stripe.com/", "darwin"), ["open", ["https://stripe.com/"]]);
  assert.deepEqual(openCommand("https://stripe.com/", "linux"), ["xdg-open", ["https://stripe.com/"]]);
  assert.equal(openCommand("https://stripe.com/", "win32")[0], "rundll32");
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "stripe.com", ""]) assert.equal(openCommand(bad, "darwin"), undefined);
});

const suggestion = { key: "9002", name: "Stripe", domain: "stripe.com", jobs: 412, hq_country: "US", verified: true };
const JOBS = { data: [{ id: "1", job_title: "Rust \x1b[31mEngineer", location: "Berlin", date_posted: "2026-12-20", url: "https://x.com/1" }], metadata: { credits_charged: 1, credits_remaining: 51169 } };
const STACK = { company: { id: "9002", name: "Stripe", domain: "stripe.com" }, num_jobs: 9, num_technologies: 40, data: [{ technology: { slug: "ruby", name: "Ruby" }, tier: "confirmed", jobs: 120 }], metadata: { credits_charged: 3 } };

const answering = (over) => ({ url }) => {
  if (url.includes("suggest")) return { body: { candidates: [suggestion] } };
  if (url.includes("/technologies")) return { body: STACK };
  if (url === "/v1/jobs/search") return { body: JOBS };
  return { body: page(over) };
};

const DRIVER = `
import { parseArgs } from ${JSON.stringify(new URL("../lib/args.mjs", import.meta.url).href)};
import { briefCommand } from ${JSON.stringify(new URL("../lib/brief.mjs", import.meta.url).href)};
import { formatError } from ${JSON.stringify(new URL("../lib/errors.mjs", import.meta.url).href)};
const { positionals, flags } = parseArgs(process.argv.slice(1));
briefCommand.run(flags, positionals).catch((error) => {
  process.stderr.write(formatError(error, Boolean(flags.agent)));
  process.exitCode = error.exit ?? 99;
});`;

function brief(args, api, { key = "jp_live_test" } = {}) {
  const home = tempHome();
  const env = { PATH: process.env.PATH, HOME: home, JOBSPIPE_BASE_URL: api.url, ...(key && { JOBSPIPE_API_KEY: key }) };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", DRIVER, "--", ...args], { env, cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("piped, it prints every field as JSON and exits", async () => {
  await withApi(answering(), async (api) => {
    const { code, stdout, stderr } = await brief(["Stripe"], api);
    assert.equal(code, 0, stderr);
    assert.equal(JSON.parse(stdout).header.description, "Payments.");
    assert.deepEqual(api.requests.map(({ url }) => url), ["/v1/companies/suggest?q=Stripe", "/v1/jobs/companies/9002?sections=header%2Ctrends%2Ctech_changes%2Clayoffs"]);
  });
});

test("a missing part exits 5 after the rest is printed", async () => {
  await withApi(answering({ layoffs: null, metadata: { ...page().metadata, failed: ["layoffs"] } }), async (api) => {
    const { code, stdout, stderr } = await brief(["Stripe", "--agent"], api);
    assert.equal(code, 5);
    assert.equal(JSON.parse(stdout).data.header.name, "Stripe");
    assert.equal(JSON.parse(stderr).error.code, "PARTIAL_RESULT");
    assert.match(stderr, /layoffs/);
  });
});

test("the paid lookup is part of the reported cost", async () => {
  const respond = (seen) => (seen.url.includes("suggest") ? { body: { candidates: [] } } : seen.url === "/v1/companies/acme.io" ? { body: { key: "9002", name: "Acme", domain: "acme.io", metadata: { credits_charged: 3 } } } : answering()(seen));
  await withApi(respond, async (api) => {
    assert.equal(JSON.parse((await brief(["acme.io", "--agent"], api)).stdout).metadata.credits_charged, 6);
  });
});

test("a dry run needs no sign-in, sends nothing and gives the most it could cost", async () => {
  await withApi(answering(), async (api) => {
    const costs = {};
    for (const text of ["Stripe", "9002", "stripe.com"]) {
      const { code, stdout } = await brief([text, "--dry-run", "--max-credits", "5"], api, { key: null });
      assert.equal(code, 0);
      costs[text] = JSON.parse(stdout);
    }
    assert.deepEqual(Object.values(costs).map((c) => c.estimated_max_credits), [3, 3, 6]);
    assert.deepEqual(Object.values(costs).map((c) => c.within_budget), [true, true, false]);
    assert.equal(costs["9002"].requests.length, 1);
    assert.equal(api.requests.length, 0);
  });
});

test("the budget holds before the first paid call", async () => {
  await withApi(answering(), async (api) => {
    const refused = await brief(["Stripe", "--max-credits", "2", "--agent"], api);
    assert.equal(refused.code, 4);
    assert.equal(JSON.parse(refused.stderr).error.code, "CREDIT_LIMIT");
    assert.equal(api.requests.length, 0);
    assert.equal((await brief(["stripe.com", "--max-credits", "3"], api)).code, 0);
  });
});

test("several matches exit 2 with a command for each", async () => {
  const twins = { body: { candidates: [suggestion, { ...suggestion, key: "77" }] } };
  await withApi(() => twins, async (api) => {
    const plain = await brief(["Stripe"], api);
    assert.equal(plain.code, 2);
    assert.deepEqual(plain.stderr.split("\n"), ['jobspipe: "Stripe" is not one exact company. Pick one:', "  jobspipe brief 9002  Stripe, stripe.com, US, 412 open roles", "  jobspipe brief 77  Stripe, stripe.com, US, 412 open roles", ""]);
    const { error } = JSON.parse((await brief(["Stripe", "--agent"], api)).stderr);
    assert.equal(error.candidates[1].command, "jobspipe brief 77");
    assert.doesNotMatch(error.message, /\n/);
  });
});

test("a company name cannot add a line to the list of candidates", async () => {
  const twins = { body: { candidates: [suggestion, { ...suggestion, key: "77", name: "Stripe\r\n  jobspipe brief 666  Stripe\u2028x\x85y" }] } };
  await withApi(() => twins, async (api) => assert.equal((await brief(["Strip"], api)).stderr.split(/[\n\u2028\x85]/).length, 4));
});

test("hidden characters are escaped in the full answer and gone from the short one", async () => {
  const hidden = "Pay\u{e0049}\u061c\u00ad\u202ements\u009b";
  const page_ = page({ header: { ...page().header, description: hidden, industry: hidden } });
  const full = agentText(page_, COMPANY, { full: [true] });
  assert.doesNotMatch(full, /[\u{e0000}-\u{e007f}\u061c\u00ad\u202e\u009b]/u);
  assert.equal(JSON.parse(full).data.header.description, hidden);
  assert.equal(JSON.parse(agentText(page_, COMPANY, {})).data.header.industry, "Payments");
});

test("a missing or extra argument is wrong usage", async () => {
  await withApi(answering(), async (api) => {
    assert.equal((await brief([], api)).code, 2);
    assert.match((await brief(["Acme", "Labs"], api)).stderr, /quotes/);
    assert.equal(api.requests.length, 0);
  });
});

function terminal({ columns = 80, rows = 30 } = {}) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode(on) { this.raw.push(on); } });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns, rows });
  const stderr = new PassThrough();
  let written = "";
  let clock = 0;
  stdout.on("data", (chunk) => (written += chunk));
  stderr.resume();
  const opened = [];
  const exits = [];
  return {
    io: { stdin, stdout, stderr, now: () => clock, env: { TERM: "xterm-256color", LANG: "en_US.UTF-8" }, openUrl: (url) => opened.push(url), exit: (code) => exits.push(code) },
    opened, exits, stdin,
    output: () => written,
    async until(pattern) {
      for (let i = 0; i < 300 && !pattern.test(written); i += 1) await sleep(10);
      assert.match(written, pattern);
    },
    async press(key, pattern) {
      written = "";
      clock += 1000;
      stdin.write(key);
      if (pattern) await this.until(pattern);
      else await sleep(20);
    },
  };
}

function inTerminal(args, body, { respond = answering(), ...size } = {}) {
  return withApi(respond, async (api) => {
    const screen = terminal(size);
    const { positionals, flags } = parseArgs([...args, "--base-url", api.url, "--api-key", "jp_live_test"]);
    const done = briefCommand.run(flags, positionals, { mode: "human", ...screen.io }).then(() => undefined, (error) => error);
    await body(screen, api, done);
  });
}

test("keys cost nothing until the cost is stated and Enter is pressed", async () => {
  await inTerminal(["Stripe"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    assert.equal(api.requests.length, 2);
    await screen.press("j", /up to 10 credits/);
    await screen.press("x");
    await screen.press("\r");
    assert.equal(api.requests.length, 2);
    await screen.press("j", /up to 10 credits[^]*Enter buys/);
    await screen.press("\r", /Rust Engineer/);
    assert.match(screen.output(), /jobspipe jobs '\{"company_key_or":\["9002"\]\}' --max-results 10/);
    assert.deepEqual(api.requests[2].body, { company_key_or: ["9002"], limit: 10 });
    await screen.press("b", /Open roles/);
    await screen.press("j", /Rust Engineer/);
    assert.equal(api.requests.length, 3);
    await screen.press("t", /up to 3 credits/);
    await screen.press("\r", /Ruby/);
    assert.equal(api.requests[3].url, "/v1/companies/stripe.com/technologies?limit=12");
    await screen.press("q", /\x1b\[\?25h/);
    assert.equal(await done, undefined);
    assert.deepEqual(screen.stdin.raw, [true, false]);
  });
});

test("the budget also covers what the keys spend", async () => {
  await inTerminal(["Stripe", "--max-credits", "6"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /over --max-credits 6/);
    await screen.press("j", /over --max-credits 6/);
    assert.equal(api.requests.length, 2);
    await screen.press("t", /up to 3 credits/);
    await screen.press("\r", /Ruby/);
    await screen.press("q");
    await done;
  });
});

test("o opens the site and w says how to watch, for free", async () => {
  await inTerminal(["Stripe"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("o", /https:\/\/stripe\.com/);
    assert.deepEqual(screen.opened, ["https://stripe.com/"]);
    await screen.press("w", /jobspipe\.dev\/dashboard\/job\/search/);
    assert.match(screen.output(), /jobspipe changes 9002 --since \d{4}-\d\d-\d\d/);
    assert.equal(api.requests.length, 2);
    await screen.press("q");
    await done;
  });
});

test("a failed key press is shown and the brief stays open", async () => {
  const respond = (seen) => (seen.url === "/v1/jobs/search" ? { status: 502, body: { error: `backend \x1b[2Jfailed ${"and it kept going ".repeat(4)}END` } } : answering()(seen));
  await inTerminal(["Stripe"], async (screen, _api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /up to 10/);
    assert.match(screen.output(), /Enter buys/);
    await screen.press("\r", /502 backend failed/);
    assert.match(screen.output(), /END/);
    await screen.press("q");
    assert.equal(await done, undefined);
  }, { respond });
});

test("Ctrl-C restores the terminal and exits 130", async () => {
  await inTerminal(["Stripe"], async (screen) => {
    await screen.until(/q.*quit/);
    await screen.press("\x03", /\x1b\[\?25h/);
    await sleep(20);
    assert.deepEqual(screen.exits, [130]);
    assert.deepEqual(screen.stdin.raw, [true, false]);
  });
});

test("a missing part still exits 5 after the keys", async () => {
  await inTerminal(["Stripe"], async (screen, _api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("q");
    assert.equal((await done).exit, 5);
  }, { respond: answering({ layoffs: null, metadata: { ...page().metadata, failed: ["layoffs"] } }) });
});

test("a narrow or short terminal prints and exits without keys", async () => {
  for (const size of [{ columns: 60 }, { rows: 10 }]) {
    await inTerminal(["Stripe"], async (screen, _api, done) => {
      assert.equal(await done, undefined);
      assert.match(screen.output(), /Open roles/);
      assert.doesNotMatch(screen.output(), /quit|\x1b\[\?25l/);
      assert.deepEqual(screen.stdin.raw, []);
    }, size);
  }
});

test("holding or pasting a key never buys, nor does an Enter that comes with it", async () => {
  await inTerminal(["Stripe"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    for (const burst of ["jjjjjjjj", "j\r", "jj\r\r", "t\rj\r"]) {
      await screen.press(burst, /credits[^]*Enter buys/);
      await screen.press("x");
    }
    await screen.press("j", /Enter buys/);
    screen.stdin.write("\r");
    await sleep(20);
    assert.equal(api.requests.length, 2);
    await screen.press("\r", /Rust Engineer/);
    assert.equal(api.requests.length, 3);
    await screen.press("q");
    await done;
  });
});

test("only the thing whose price is shown is bought", async () => {
  await inTerminal(["Stripe"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /up to 10/);
    await screen.press("t", /up to 3/);
    await screen.press("\r", /Ruby/);
    assert.equal(api.requests.length, 3);
    assert.match(api.requests[2].url, /technologies/);
    for (const other of ["w", "b", "o", "\x1b[A", " "]) {
      await screen.press("j", /up to 10/);
      await screen.press(other);
      await screen.press("\r");
    }
    assert.equal(api.requests.length, 3);
    await screen.press("q");
    await done;
  });
});

test("keys typed before the page is drawn are dropped", async () => {
  const screens = [];
  const respond = (seen) => {
    screens[0].stdin.write("j\rqjj\r");
    return answering()(seen);
  };
  await withApi(respond, async (api) => {
    const screen = terminal();
    screens.push(screen);
    const { positionals, flags } = parseArgs(["Stripe", "--base-url", api.url, "--api-key", "jp_live_test"]);
    const done = briefCommand.run(flags, positionals, { mode: "human", ...screen.io });
    await screen.until(/q.*quit/);
    await sleep(50);
    assert.equal(api.requests.length, 2);
    assert.doesNotMatch(screen.output(), /Enter buys/);
    await screen.press("q");
    await done;
  });
});

test("Ctrl-C typed before the page is drawn still stops", async () => {
  const screens = [];
  await withApi((seen) => {
    screens[0].stdin.write("j\x03");
    return answering()(seen);
  }, async (api) => {
    const screen = terminal();
    screens.push(screen);
    const { positionals, flags } = parseArgs(["Stripe", "--base-url", api.url, "--api-key", "jp_live_test"]);
    await briefCommand.run(flags, positionals, { mode: "human", ...screen.io });
    assert.deepEqual(screen.exits, [130]);
    assert.deepEqual(screen.stdin.raw, [true, false]);
  });
});

test("a purchase whose answer is lost counts against --max-credits", async () => {
  for (const reply of [{ cut: "{" }, { cut: null }, { body: "{half" }]) {
    const respond = (seen) => (seen.url === "/v1/jobs/search" ? reply : answering()(seen));
    await inTerminal(["Stripe", "--max-credits", "13"], async (screen, api, done) => {
      await screen.until(/q.*quit/);
      await screen.press("j", /up to 10/);
      await screen.press("\r", /account\b/);
      await screen.press("j", /over --max-credits 13/);
      await screen.press("\r");
      assert.equal(api.requests.length, 3);
      await screen.press("q");
      await done;
    }, { respond });
  }
});

test("a terminal that reports 0 columns gets 80", async () => {
  await inTerminal(["Stripe"], async (screen, _api, done) => {
    assert.equal(await done, undefined);
    assert.match(screen.output(), /Open roles.*412 in 18 countries/);
  }, { columns: 0, rows: 0 });
});

const WITH_NULLS = {
  trends: { ...page().trends, share_index: { weeks: [null, { company_new: 3 }] }, function_mix: { functions: [null, { job_function: "Sales", recent: 3, prior: 1 }] } },
  tech_changes: { observed_days: 90, new_technologies: [null, { slug: "rust", name: "Rust" }] },
  layoffs: { last_12_months: null, notices: [null] },
};

test("null rows inside a paid brief are skipped", async () => {
  assert.match(show(WITH_NULLS), /New in 30 days +Rust\n/);
  assert.deepEqual(JSON.parse(agentText(page(WITH_NULLS), COMPANY, {})).data.tech_changes.new_technologies, [{ slug: "rust", name: "Rust" }]);
  const respond = (seen) => (seen.url === "/v1/jobs/search" ? { body: { ...JOBS, data: [null, ...JOBS.data] } } : answering()(seen));
  await inTerminal(["Stripe"], async (screen, _api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /up to 10/);
    await screen.press("\r", /Rust Engineer/);
    await screen.press("q");
    await done;
  }, { respond });
});

test("a paid page that cannot be laid out is still printed whole", async () => {
  await withApi(answering({ trends: { share_index: { weeks: 5 }, momentum: 7, function_mix: { functions: "x" } }, layoffs: "none", tech_changes: 4, metadata: { credits_charged: 3, failed: 5 } }), async (api) => {
    const { code, stdout } = await brief(["Stripe", "--agent"], api);
    assert.equal(code, 0);
    assert.match(stdout, /412/);
  });
});

test("only a plain Enter buys: Esc and every other key cancel, also when a terminal merges them", async () => {
  await inTerminal(["Stripe"], async (screen, api, done) => {
    await screen.until(/q.*quit/);
    for (const keys of ["\x1b\r", "\x1b\x1b\r", "\x1b\n", "\n", "\x1b[13;2u", "\x1b[27;5;13~", "\x1bOM", "\x1b[200~\r\x1b[201~", "\x1bx", "J", "\x1bj"]) {
      await screen.press("x");
      await screen.press("j", /up to 10/);
      await screen.press(keys);
      if (/j$/i.test(keys)) await screen.press("x");
      await screen.press("\r");
      assert.equal(api.requests.length, 2, JSON.stringify(keys));
    }
    await screen.press("j", /up to 10/);
    screen.stdin.write("\x1b");
    await sleep(100);
    screen.stdin.write("\r");
    await sleep(700);
    await screen.press("\r");
    assert.equal(api.requests.length, 2);
    await screen.press("q");
    await done;
  });
});

test("nothing is bought unless the whole question is on the screen", async () => {
  for (const [columns, rows] of [[60, 16], [40, 24], [80, 8], [12, 30], [79, 11]]) {
    await inTerminal(["Stripe"], async (screen, api, done) => {
      await screen.until(/q.*quit/);
      await screen.press("j", /up to 10 credits[^]*Enter buys, any other key cancels/);
      Object.assign(screen.io.stdout, { columns, rows });
      await screen.press("", undefined);
      screen.io.stdout.emit("resize");
      await sleep(20);
      const shown = screen.output().replace(/\x1b\[[\d;?]*[A-Za-z]/g, "").replace(/\s+/g, " ");
      const isWhole = /up to 10 credits\..*Enter buys, any other key cancels/.test(shown);
      await screen.press("\r");
      await sleep(40);
      assert.equal(api.requests.length, isWhole ? 3 : 2, `${columns}x${rows} ${shown.slice(-200)}`);
      if (rows < 10) assert.equal(isWhole, false);
      await screen.press("q");
      await done;
    });
  }
});

test("the question is wrapped at the real width when there is no logo", () => {
  const { lines } = viewLines({ brief: buildBrief(page(), COMPANY), answers: {}, isOpen: true, note: "one two three four five six seven eight nine ten" }, { cols: 60, style: { color: true } });
  assert.ok(lines.includes("  one two three four five six seven eight nine ten"), lines.join("\n"));
});

test("a page that fails after the paid lookup says what was charged and retries by key", async () => {
  const lookup = (seen) => (seen.url.includes("suggest") ? { body: { candidates: [] } } : seen.url === "/v1/companies/acme.io" ? { body: { key: "9002", name: "Acme", domain: "acme.io", metadata: { credits_charged: 3 } } } : undefined);
  for (const reply of [{ status: 504, body: { error: "Timed out" } }, { cut: "{" }]) {
    await withApi((seen) => lookup(seen) ?? reply, async (api) => {
      const { stderr } = await brief(["acme.io"], api);
      assert.match(stderr, /website cost 3 credits.*jobspipe brief 9002/);
      const { error } = JSON.parse((await brief(["acme.io", "--agent"], api)).stderr);
      assert.match(error.message, /website cost 3 credits/);
      assert.equal(error.credits_charged, 3);
      assert.equal(error.next_command, "jobspipe brief 9002");
    });
  }
  await withApi(() => ({ status: 504, body: { error: "Timed out" } }), async (api) => {
    assert.doesNotMatch((await brief(["9002"], api)).stderr, /website/);
  });
});

test("a page with no price counts as its most, in the text and against the limit", async () => {
  const unpriced = { metadata: { ...page().metadata, credits_charged: undefined } };
  assert.match(show(unpriced), /up to 3 credits spent/i);
  const { summary, metadata } = JSON.parse(agentText(page(unpriced), COMPANY, {}));
  assert.match(summary, /[Uu]p to 3 credits spent/);
  assert.equal(metadata.credits_charged, undefined);
  assert.equal(metadata.credits_charged_up_to, 3);
  await inTerminal(["Stripe", "--max-credits", "12"], async (screen, _api, done) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /over --max-credits 12/);
    await screen.press("q");
    await done;
  }, { respond: answering(unpriced) });
});

test("a paid answer of an unknown shape is shown as it was sent", async () => {
  const odd = [["j", { data: { jobs: [{ job_title: "Welder" }] }, metadata: { credits_charged: 10 } }], ["j", { data: [{ role: "Welder" }] }], ["j", null], ["t", { data: "Welder" }], ["t", { data: [{ technology: 5, jobs: "Welder" }] }]];
  for (const [key, body] of odd) {
    const respond = (seen) => (seen.url === "/v1/jobs/search" || seen.url.includes("/technologies") ? { body: JSON.stringify(body) } : answering()(seen));
    await inTerminal(["Stripe"], async (screen, api, done) => {
      await screen.until(/q.*quit/);
      await screen.press(key, /up to/);
      await screen.press("\r", body ? /Welder/ : /null/);
      assert.doesNotMatch(screen.output(), /no open roles|no technologies/);
      await screen.press("b");
      await screen.press(key);
      assert.equal(api.requests.length, 3);
      await screen.press("q", /\x1b\[\?25h/);
      await done;
      assert.ok(screen.output().includes(JSON.stringify(body)), screen.output().slice(-300));
    }, { respond });
  }
});

test("Ctrl-C while a purchase is under way records it", async () => {
  const respond = (seen) => (seen.url === "/v1/jobs/search" ? undefined : answering()(seen));
  await inTerminal(["Stripe"], async (screen, api) => {
    await screen.until(/q.*quit/);
    await screen.press("j", /up to 10/);
    await screen.press("\r", /Getting/);
    while (api.requests.length < 3) await sleep(5);
    await screen.press("\x03");
    assert.deepEqual(screen.exits, [130]);
    const last = readFileSync(join(configDir(), "activity.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).at(-1);
    assert.deepEqual([last.error, last.max_credits], ["INTERRUPTED", 10]);
  }, { respond });
});
