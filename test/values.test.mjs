import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { knownSource, similar } from "../lib/values.mjs";
import { AS_AGENT, PERSON, run, withApi } from "./helpers.mjs";

const JOBS = ["jobs", "--title", "rust"];
const REFUSED = [
  ["a misspelled field", [...JOBS, "--select", "job_titel"], /--select.*"job_titel".*Did you mean job_title\?/],
  ["one wrong field among good ones", [...JOBS, "--select", "id,compnay"], /"compnay".*company/],
  ["a field of another command", ["companies", "--title", "x", "--select", "job_title"], /"job_title".*name/],
  ["a nested field, naming its parent", [...JOBS, "--select", "company_object.domain"], /company_object\?/],
  ["an unknown field with nothing close, listing the choices", ["account", "--select", "zzzzzz"], /plan, .*credits_remaining/],
  ["a short seniority", [...JOBS, "--seniority", "snr"], /--seniority.*"snr".*Did you mean senior\?/],
  ["a seniority postings do not use", [...JOBS, "--seniority", "junior"], /entry_level/],
  ["a seniority nobody knows", [...JOBS, "--seniority", "wizard"], /entry_level, mid_level, senior, director, executive/],
  ["a seniority for salary", ["salary", "--title", "nurse", "--seniority", "snr"], /senior/],
  ["an employment type", [...JOBS, "--employment-type", "permanent"], /full-time/],
  ["a work arrangement", [...JOBS, "--work-arrangement", "hybird"], /hybrid/],
  ["home office as an arrangement", [...JOBS, "--work-arrangement", "wfh"], /remote/],
  ["a dimension", ["count", "--by", "contry", "--title", "rust"], /--by.*country/],
  ["the company dimension, naming the command", ["count", "--by", "company", "--title", "rust"], /jobspipe companies/],
  ["a wrong dimension in a list", ["count", "--by", "country,senority"], /seniority/],
  ["three dimensions", ["count", "--by", "country,city,skill"], /two/],
  ["the same dimension twice", ["count", "--by", "country,country"], /once/],
  ["an interval", ["count", "--by", "posted", "--interval", "weekly"], /week\?/],
  ["an interval without posted", ["count", "--by", "country", "--interval", "week"], /--by posted/],
  ["a layoff kind", ["layoffs", "--kind", "closures"], /closure/],
  ["a scan mode", ["stack", "a.com", "--mode", "rendered"], /render/],
  ["a feedback category", ["feedback", "x", "--category", "data-qualty"], /data_quality/],
  ["a company section", ["company", "1", "--sections", "header,trend"], /trends/],
  ["a date in another format", [...JOBS, "--since", "2026/12/01"], /--since.*YYYY-MM-DD.*2026-12-01/],
  ["a date without zeros", [...JOBS, "--until", "2026-12-1"], /--until.*2026-12-01/],
  ["a day that does not exist", [...JOBS, "--since", "2026-02-30"], /not a day/],
  ["a word for a date", ["changes", "1", "--since", "yesterday"], /--since.*YYYY-MM-DD/],
  ["a time where only a day is read", ["changes", "1", "--since", "2026-12-01T00:00:00Z"], /YYYY-MM-DD/],
  ["a layoffs date", ["layoffs", "--since", "12-2026"], /YYYY-MM-DD/],
  ["dates the wrong way round", [...JOBS, "--since", "2026-12-02", "--until", "2026-12-01"], /--since.*after.*--until/],
];
for (const [name, args, message] of REFUSED) {
  test(`refuses ${name}, before anything is sent`, () =>
    withApi(undefined, async (api) => {
      const result = await run(args, { api, env: AS_AGENT });
      assert.equal(result.code, 2, result.stderr);
      assert.match(JSON.parse(result.stderr).error.message, message);
      assert.equal(api.requests.length, 0);
    }));
  test(`piped, ${name} is sent as 0.3 sent it, with one short warning`, () =>
    withApi(undefined, async (api) => {
      const result = await run(args, { api });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(api.requests.length, 1);
      assert.match(result.stderr, /^jobspipe: warning: .+\n$/);
      assert.ok(result.stderr.length < 200, result.stderr);
      for (const value of args.slice(1).filter((arg) => !arg.startsWith("--") && args[args.indexOf(arg) - 1] !== "--select")) {
        for (const part of value.split(",")) assert.ok(decodeURIComponent(`${api.requests[0].url}${api.requests[0].raw}`).includes(part), part);
      }
    }));
}

const SENT = [
  ["older seniority names", ["--seniority", "lead", "--seniority", "mid"], { job_seniority_or: ["lead", "mid"] }],
  ["names the search reads though the spec lists them for pay only", ["--seniority", "internship", "--seniority", "associate"], { job_seniority_or: ["internship", "associate"] }],
  ["a level in any spelling", ["--seniority", "Entry Level", "--seniority", "SENIOR"], { job_seniority_or: ["entry_level", "senior"] }],
  ["an employment type in any spelling", ["--employment-type", "Full Time", "--employment-type", "part_time"], { employment_type_or: ["full-time", "part-time"] }],
  ["a date with a time, which job search reads", ["--since", "2026-12-01T10:00:00Z"], { posted_at_gte: "2026-12-01T10:00:00Z" }],
  ["a source it has never heard of", ["--source", "newboard"], { source_or: ["newboard"] }],
];
for (const [name, args, body] of SENT) {
  test(`accepts ${name}`, () =>
    withApi(undefined, async (api) => {
      const result = await run(["jobs", ...args], { api, env: AS_AGENT });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(api.requests[0].body, body);
    }));
}

test("every documented field can be selected, spaces and all", () =>
  withApi(() => ({ body: { data: [{ id: "a", company: "b" }] } }), async (api) => {
    const result = await run([...JOBS, "--select", " id , company", "--jsonl"], { api });
    assert.equal(result.stdout, '{"id":"a","company":"b"}\n');
  }));

test("similar finds typos, word starts and dropped letters, and stays quiet otherwise", () => {
  assert.equal(similar("linkdin", ["indeed", "linkedin"]), "linkedin");
  assert.equal(similar("Senoir", ["senior", "director"]), "senior");
  assert.equal(similar("snr", ["entry", "senior"]), "senior");
  assert.equal(similar("exec", ["executive"]), "executive");
  assert.equal(similar("qqqq", ["senior", "director"]), undefined);
  assert.equal(similar("x", ["ex", "yx"]), undefined);
});

test("a source is known in any spelling and by its other names", () => {
  for (const name of ["linkedin", "CV-Library", "yc", "Welcome to the Jungle", "bundesagentur"]) assert.ok(knownSource(name), name);
  assert.ok(!knownSource("linkdin"));
});

test("a person at a terminal gets the strict checks too", () =>
  withApi(undefined, async (api) => {
    assert.equal((await run([...JOBS, "--seniority", "snr"], { api, ...PERSON })).code, 2);
    await run([...JOBS, "--seniority", "Senior"], { api, ...PERSON });
    assert.deepEqual(api.requests.map(({ body }) => body.job_seniority_or), [["senior"]]);
  }));

test("piped, a value is sent as it was typed, naming the usual spelling", () =>
  withApi(undefined, async (api) => {
    const result = await run([...JOBS, "--seniority", "Senior", "--employment-type", "Full Time"], { api });
    assert.equal(result.code, 0);
    assert.deepEqual(api.requests[0].body, { job_title_or: ["rust"], job_seniority_or: ["Senior"], employment_type_or: ["Full Time"] });
    assert.match(result.stderr, /^jobspipe: warning: --seniority "Senior".*senior.*\n$/);
    const fine = await run([...JOBS, "--seniority", "senior"], { api });
    assert.equal(fine.stderr, "");
  }));

test("a piped source with a typo is sent, with a warning that names the source it may be", () =>
  withApi(undefined, async (api) => {
    const result = await run([...JOBS, "--source", "linkdin"], { api });
    assert.equal(result.code, 0);
    assert.deepEqual(api.requests[0].body.source_or, ["linkdin"]);
    assert.match(result.stderr, /linkedin/);
    assert.equal((await run([...JOBS, "--source", "newboard"], { api })).stderr, "");
  }));

test("a warning cannot carry escape codes, and errors of --agent --json stay one JSON line", () =>
  withApi(() => ({ status: 400, body: { error: "no" } }), async (api) => {
    assert.doesNotMatch((await run([...JOBS, "--seniority", "\x1b[2Jsnr"], { api })).stderr, /\x1b/);
    const { stderr } = await run([...JOBS, "--seniority", "snr", "--agent", "--json"], { api });
    assert.equal(JSON.parse(stderr).error.code, "INVALID_REQUEST");
  }));

test("piped, On-Site is no typo, because it was always sent as onsite", () =>
  withApi(undefined, async (api) => {
    const { stderr } = await run([...JOBS, "--work-arrangement", "On-Site"], { api });
    assert.deepEqual(api.requests[0].body.work_arrangement_or, ["onsite"]);
    assert.equal(stderr, "");
  }));
