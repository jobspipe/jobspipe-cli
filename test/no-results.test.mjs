import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { AS_AGENT, run, withApi } from "./helpers.mjs";

const NOTHING = { body: { data: [], metadata: { next_cursor: null, credits_charged: 0, credits_remaining: 90, total_jobs: 0 } } };

async function miss(args, reply = NOTHING, options = { env: AS_AGENT }) {
  return withApi(() => reply, async (api) => {
    const result = await run(args, { api, ...options });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(api.requests.length, 1);
    return { ...result, ...(options.env ? JSON.parse(result.stdout) : {}) };
  });
}

test("a search that finds nothing names the likely filters and one looser command", async () => {
  const { summary, data, hints, next } = await miss(["jobs", "--title", "rust", "--work-arrangement", "hybrid", "--min-salary", "200000", "--country", "DE"]);
  assert.equal(summary, "No jobs matched. 0 credits spent, 90 left");
  assert.deepEqual(data, []);
  assert.match(hints[0], /--work-arrangement.*state/);
  assert.match(hints[1], /--min-salary.*pay/);
  assert.deepEqual(next, ["jobspipe jobs --title rust --country DE --min-salary 200000"]);
});

const LOOSENED = [
  ["a mistyped source", ["jobs", "--title", "rust", "--source", "linkdin"], /"linkdin" may not be a source name.*linkedin/, "jobspipe jobs --title rust --source linkedin"],
  ["a source nobody knows", ["jobs", "--title", "rust", "--source", "zzzzzz"], /"zzzzzz" may not be a source name/, "jobspipe jobs --title rust"],
  ["a real source", ["jobs", "--title", "rust", "--source", "ashby"], /--source keeps only postings from ashby/, "jobspipe jobs --title rust"],
  ["remote as an arrangement", ["jobs", "--title", "rust", "--work-arrangement", "remote"], /--work-arrangement/, "jobspipe jobs --title rust --remote"],
  ["an exact city", ["jobs", "--title", "rust", "--city", "Bay Area"], /--city.*whole/, 'jobspipe jobs --title rust --location "Bay Area"'],
  ["a company name", ["jobs", "--company", "Labs"], /--company.*first word/, "jobspipe jobs --company-like Labs"],
  ["a company domain", ["jobs", "--company-domain", "https://www.stripe.com/jobs"], /--company-domain/, "jobspipe jobs --company-like stripe"],
  ["a short window", ["jobs", "--title", "rust", "--max-age-days", "2"], /last 2 days/, "jobspipe jobs --title rust --max-age-days 30"],
  ["a long title", ["jobs", "--title", "senior staff rust engineer"], /--title.*whole phrase/, 'jobspipe jobs --title "staff rust engineer"'],
  ["one word that finds nothing", ["jobs", "--title", "rustacean"], /--title/, "jobspipe plan rustacean"],
  ["a count", ["count", "--by", "country", "--title", "rust", "--seniority", "senior"], /--seniority.*state/, "jobspipe count --title rust --by country"],
  ["companies", ["companies", "--title", "rust", "--employment-type", "contract"], /--employment-type/, "jobspipe companies --title rust"],
  ["a level in a JSON filter the flags would have caught", ["jobs", '{"job_title_or":["rust"],"job_seniority_or":["snr"]}'], /"snr" is not a level.*senior/, "jobspipe jobs --title rust --seniority senior"],
  ["a JSON filter no flag has", ["jobs", '{"job_title_or":["rust"],"max_applicant_count":3}'], /max_applicant_count/, "jobspipe jobs --title rust"],
  ["a JSON filter that stays", ["jobs", '{"skills_or":["it\'s"],"min_salary_usd":5}'], /--min-salary/, `jobspipe jobs '{"skills_or":["it'\\''s"]}'`],
  ["layoffs by name", ["layoffs", "--company", "Google"], /--company.*domain/, "jobspipe layoffs"],
  ["layoffs with several filters", ["layoffs", "--state", "ca", "--min-employees", "900"], /--min-employees/, "jobspipe layoffs --state ca"],
  ["a technology in one country", ["tech", "snowflake", "--country", "MT"], /--country/, "jobspipe tech snowflake"],
  ["a technology", ["tech", "snowflak"], /"snowflak"/, "jobspipe jobs --description snowflak"],
];
for (const [name, args, hint, next] of LOOSENED) {
  test(`${name}: says why and offers ${next}`, async () => {
    const answer = await miss(args);
    assert.match(answer.hints.join(" "), hint);
    assert.deepEqual(answer.next, [next]);
  });
}

test("pay with too few postings, and a scan that saw nothing, offer a wider try", async () => {
  const pay = await miss(["salary", "--title", "nurse", "--city", "Bern", "--country", "CH"], { body: { count: 3, percentiles: null, suppressed: true } });
  assert.deepEqual(pay.next, ["jobspipe salary --title nurse --country CH"]);
  const scan = await miss(["stack", "a.com"], { body: { domain: "a.com", detected: [], http_status: 200 } });
  assert.match(scan.summary, /^No technologies found on a\.com/);
  assert.deepEqual(scan.next, ["jobspipe stack a.com --mode render"]);
});

test("the pages after the first, and a poll for news, are not explained as a miss", async () => {
  for (const args of [["--title", "rust", "--offset", "500"], ['{"job_title_or":["rust"],"page":3}'], ['{"job_title_or":["rust"],"delta_cursor":"d"}']]) {
    const { hints, summary } = await miss(["jobs", ...args]);
    assert.equal(hints, undefined);
    assert.match(summary, /^No more jobs/);
  }
});

test("page 1 is still the first page", async () => {
  assert.match((await miss(["jobs", '{"job_title_or":["rust"],"page":1}'])).summary, /^No jobs matched/);
});

test("piped output of an empty answer does not change, and the only hint is the typo", async () => {
  const result = await miss(["jobs", "--title", "rust", "--source", "linkdin"], NOTHING, {});
  assert.equal(result.stdout, `${JSON.stringify(NOTHING.body, null, 2)}\n`);
  assert.equal(result.stderr, 'jobspipe: warning: --source "linkdin" may not be a source name. Did you mean linkedin?\n');
});
