import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs } from "../lib/args.mjs";
import { answerFor } from "../lib/answers.mjs";
import { payRange, relativeDate } from "../lib/format.mjs";
import { humanText } from "../lib/output.mjs";
import { displayWidth, palette } from "../lib/table.mjs";
import { ANSWERS, ARGS, job, jobsPage } from "./fixtures.mjs";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const DATES = [
  ["2026-12-24T08:00:00Z", "today"], ["2026-12-24", "today"], ["2026-12-23", "1d"], ["2026-12-23 06:40:00", "1d"], ["2026-12-12", "12d"],
  ["2026-12-03", "3w"], ["2026-09-20", "3mo"], ["2024-10-01", "2y"], ["2027-01-01", "2027-01-01"], [null, ""], ["soon", ""],
];
for (const [date, text] of DATES) test(`${date} reads as "${text}"`, () => assert.equal(relativeDate(date, NOW), text));

const PAY = [
  [{ salary_currency: "USD", min_annual_salary: 120000, max_annual_salary: 150000 }, "$120K-150K"],
  [{ salary_currency: "EUR", min_annual_salary: 62500, max_annual_salary: 62500 }, "€63K"],
  [{ salary_currency: "CHF", min_annual_salary: 100000, max_annual_salary: null }, "CHF 100K+"],
  [{ salary_currency: "INR", min_annual_salary: null, max_annual_salary: 2400000 }, "to ₹2.4M"],
  [{ salary_currency: null, min_annual_salary_usd: 90000, max_annual_salary_usd: 100000 }, "$90K-100K"],
  [{ salary_currency: "\x1b[31m", min_annual_salary: 5, max_annual_salary: 9 }, ""],
  [{}, ""],
];
for (const [row, text] of PAY) test(`pay ${JSON.stringify(row)} reads as "${text}"`, () => assert.equal(payRange(row), text));

function show(name, { body = ANSWERS[name], extra = [], width = 80, color = false, saved = true } = {}) {
  const { flags, positionals } = parseArgs([...ARGS[name], ...extra]);
  const request = { body: { job_title_or: ["data engineer"], limit: 5 } };
  const answer = answerFor(name, { result: body, request, flags, positionals: positionals.slice(1), first: 1, isSaved: saved, canContinue: saved });
  return humanText(answer, { flags, width, paint: palette(color) });
}

test("jobs are a numbered table with pay and age, then the count and credits, then what to do next", () => {
  const lines = show("jobs").trim().split("\n");
  assert.match(lines[0], /# +Job +Company +Location +Pay +Posted/);
  assert.match(lines[1], /1 +Senior Data Engineer +Northwind Labs +San Fran.* +\$150K-190K +1d$/);
  assert.equal(lines.at(-2).trim(), "5 jobs, more available. 5 credits spent, 51,170 left");
  assert.match(lines.at(-1), /Next +jobspipe jobs --more +jobspipe open 1/);
});

for (const name of Object.keys(ANSWERS)) {
  test(`${name} fits every width, says nothing undefined and has no colour when it is off`, () => {
    for (const width of [30, 52, 80, 120]) {
      const text = show(name, { width });
      assert.doesNotMatch(text, /undefined|null|NaN|\[object|\x1b/, text);
      const table = text.split("\n").filter((line) => !line.includes("jobspipe "));
      for (const line of table) assert.ok(displayWidth(line) <= width, `${width}: ${line}`);
    }
    if (name !== "feedback") assert.match(show(name, { color: true }), /\x1b\[/);
  });
}

test("hostile text in a posting cannot move the cursor, change colour or fake a line", () => {
  const evil = job(1, { job_title: "Dev\x1b[2J\x1b]0;pwned\x07\r\n  9  Fake row", company: "\u202Eevil\u009b1m" });
  const text = show("jobs", { body: { ...jobsPage(1), data: [evil] } });
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f-\x9f\u202e]/);
  assert.equal(text.split("\n").filter((line) => line.includes("Fake row")).length, 1);
  assert.match(text, /1 +Dev 9 Fake row/);
});

test("rows after the first page keep counting", () => {
  const { flags } = parseArgs(["jobs", "--more"]);
  const answer = answerFor("jobs", { result: jobsPage(2), request: { body: {} }, flags, positionals: [], first: 26, isSaved: true });
  const text = humanText(answer, { flags, width: 80, paint: palette(false) });
  assert.match(text, /^ *27 +Senior/m);
  assert.match(text, /Jobs 26 to 27/);
});

test("--select shows those fields as columns, and --full lists every filled field", () => {
  const text = show("jobs", { extra: ["--select", "job_title,seniority,keyword_slugs"] });
  assert.match(text, /# +job_title +seniority +keyword_slugs/);
  assert.match(text, /python, sql/);
  const full = show("jobs", { extra: ["--full"] });
  assert.match(full, /normalized_title +Data Engineer/);
  assert.doesNotMatch(full, /closed_at/);
});

test("the pages of one thing read as sentences and labels", () => {
  assert.match(show("company"), /Northwind Labs\n +Open jobs +14 in 2 countries[\s\S]*ago\n[\s\S]*northwind\.example[\s\S]*Staff +60[\s\S]*ROS/);
  assert.match(show("salary"), /Median[\s\S]*\$165,000[\s\S]*\$118,000[\s\S]*\$225,000/);
  assert.match(show("changes"), /posted 6 roles[\s\S]*Robotics Engineer/);
  assert.match(show("account"), /Plan +builder[\s\S]*9,874 of 10,000/);
  assert.match(show("count"), /senior +910 +402 +49%/);
  assert.match(show("count"), /not stated +320/);
  assert.match(show("plan"), /Senior Rust titles[\s\S]*jobspipe jobs --title "senior rust engineer" --country DE --city Berlin --limit 10/);
});

test("a miss explains itself in words", () => {
  const { flags, positionals } = parseArgs(["jobs", "--title", "rust", "--source", "linkdin"]);
  const request = { body: { job_title_or: ["rust"], source_or: ["linkdin"] } };
  const answer = answerFor("jobs", { result: { data: [], metadata: { credits_charged: 0, credits_remaining: 1234 } }, request, flags, positionals: positionals.slice(1), first: 1, isSaved: true });
  const text = humanText(answer, { flags, width: 80, paint: palette(false) });
  assert.match(text, /No jobs matched\. 0 credits spent, 1,234 left/);
  assert.match(text, /linkedin/);
  assert.match(text, /Next +jobspipe jobs --title rust --source linkedin/);
});


test("a plan does not repeat the command it already shows", () => {
  assert.equal(show("plan").match(/senior rust engineer/g).length, 1);
});

test("a plan whose filters hold escape codes shows no command for them", () => {
  const searches = [{ label: "Bad", filters: { job_title_or: ["a\x1b[2J\x1b]0;x\x07\u009bb\nc"] } }, ANSWERS.plan.searches[0]];
  const text = show("plan", { body: { ...ANSWERS.plan, searches } });
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f-\x9f]|undefined/);
  assert.equal(text.match(/jobspipe jobs/g).length, 1);
});

test("200,000 characters without a space are shown quickly", () => {
  const start = performance.now();
  show("jobs", { body: { ...jobsPage(1), data: [job(1, { description: "x".repeat(200_000), job_title: "y".repeat(200_000) })] }, extra: ["--full"] });
  assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms`);
});
