import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ANSWERS, ARGS, job, jobsPage } from "./fixtures.mjs";
import { AS_AGENT, PERSON, run, withApi } from "./helpers.mjs";

async function ask(name, body = ANSWERS[name], extra = [], options = {}) {
  return withApi(() => ({ body }), async (api) => {
    const result = await run([...ARGS[name], ...extra], { api, env: AS_AGENT, ...options });
    assert.equal(result.code, 0, result.stderr);
    return { ...result, answer: JSON.parse(result.stdout), lines: result.stdout.trimEnd().split("\n") };
  });
}

test("five jobs are under 2,000 characters with their links, and the first line carries the answer", async () => {
  const { stdout, answer, lines } = await ask("jobs");
  assert.ok(stdout.length < 2000, `${stdout.length} characters`);
  assert.equal(answer.summary, "5 jobs, more available. 5 credits spent, 51170 left");
  assert.match(lines[0], /^\{"summary":"5 jobs.*","data":\[$/);
  assert.equal(lines.length, 7);
  for (const line of lines.slice(1, 6)) assert.ok(JSON.parse(line.replace(/,$/, "")).url.startsWith("https://"));
  assert.deepEqual(answer.next, ['jobspipe jobs --title "data engineer" --limit 5 --cursor eyJvIjo1fQ']);
  assert.deepEqual(answer.metadata, { next_cursor: "eyJvIjo1fQ", credits_charged: 5, credits_remaining: 51170 });
});

test("a job keeps the API's names, and leaves out what is empty", async () => {
  const { answer } = await ask("jobs", { ...jobsPage(1), data: [job(1, { salary_string: null, min_annual_salary_usd: null, max_annual_salary_usd: null, remote: true, location: "" })] });
  assert.deepEqual(Object.keys(answer.data[0]), ["id", "job_title", "company", "remote", "date_posted", "url"]);
  assert.match(answer.data[0].date_posted, /^\d{4}-\d{2}-\d{2}$/);
});

test("--agent alone gives the same answer as a detected agent", async () => {
  const flagged = await ask("jobs", undefined, ["--agent"], { env: {} });
  assert.equal(flagged.stdout, (await ask("jobs")).stdout);
});

test("--full keeps every field, --select wins over it, and --max-chars still cuts", async () => {
  const full = (await ask("jobs", undefined, ["--full"])).answer;
  assert.equal(full.data[0].normalized_title, "Data Engineer");
  assert.equal(full.data[0].closed_at, null);
  assert.ok(full.metadata.field_coverage);
  const selected = (await ask("jobs", undefined, ["--full", "--select", "id,closed_at"])).answer;
  assert.deepEqual(Object.keys(selected.data[0]), ["id", "closed_at"]);
  const cut = (await ask("jobs", undefined, ["--select", "description", "--max-chars", "10"])).answer;
  assert.deepEqual(cut.data[0], { description: "We are loo…", truncated_fields: ["description"] });
});

test("control characters never reach the output raw and stay in the value", async () => {
  const page = { ...jobsPage(1), data: [job(1, { description: "a\u009b31m\u202Eb\nc" })] };
  const { stdout, answer } = await ask("jobs", page, ["--select", "description"]);
  assert.doesNotMatch(stdout, /[\u0080-\u009f\u202e]/);
  assert.equal(answer.data[0].description, "a\u009b31mb\nc");
});

test("what the API says about how it read the request is passed on, paging advice is not", async () => {
  const notices = [{ code: "more_results", message: "x" }, { code: "location_word_ignored", message: "Anywhere is not a place." }];
  const { answer } = await ask("jobs", jobsPage(1, { notices, total_results: 412 }));
  assert.deepEqual(answer.metadata.notices, ["Anywhere is not a place."]);
  assert.match(answer.summary, /^1 of 412 jobs, more available/);
});

const EXPECTED = {
  count: [/^1840 jobs in 3 groups by seniority\. 5 credits spent, 9869 left$/, { key: { seniority: "senior" }, jobs: 910, companies: 402 }],
  companies: [/^2 of 40 companies, more available\. 6 credits spent$/, { key: "9002", name: "Company 9002", domain: "c9002.example", jobs: 305, countries: 12, industry: "Software", employee_count: 190000, hq_city: "Mountain View", hq_country: "US", last_posted: "2026-10-07" }],
  salary: [/^Median advertised pay is 165000 USD a year, from 1843 pay ranges, high confidence. Up to 3 credits spent$/, { occupation_code: "2512", occupation_label: "Software Developers", country: "US", window_days: 90, count: 1843, currency: "USD", percentiles: ANSWERS.salary.percentiles, confidence: "high" }],
  layoffs: [/^1 of 7 layoff notices, more available\. 1 credit spent, 12 left$/, { id: "8813620347113906411", employer: "Northwind Labs, Inc.", city: "San Francisco", state: "CA", employees: 142, kind: "layoff", notice_date: "2026-10-14", effective_date: "2026-12-13", company: { key: "3837186692681720328", domain: "northwind.example" } }],
  stack: [/^1 technology found on stripe\.com\. Up to 5 credits spent$/, { slug: "react", name: "React", categories: ["JavaScript frameworks"], confidence: 95 }],
  tech: [/^1 company\. 3 credits spent, 40 left$/, { id: "3837186692681720328", name: "Contoso", domain: "contoso.example", num_jobs_found: 214, num_jobs_last_30_days: 40, country_code: "US", industry: "Software", employee_count: 190000 }],
  plan: [/^Senior Rust jobs in Berlin\. 2 searches planned\. 0 credits spent$/, ANSWERS.plan.searches[0]],
  account: [/^9874 credits left on the builder plan$/, { plan: "builder", credits_remaining: 9874, monthly_credits: 10000, credits_used: 126, month: "2026-10", max_results_per_request: 100, requests_per_second: 5, email: "dev@example.com" }],
  feedback: [/^Thanks\. A person reads every report$/, { id: "5d1f0c7e" }],
};
for (const [name, [summary, firstRow]] of Object.entries(EXPECTED)) {
  test(`${name} answers in its first line and keeps rows small`, async () => {
    const { answer, stdout } = await ask(name);
    assert.match(answer.summary, summary);
    assert.deepEqual(answer.data[0], firstRow);
    assert.ok(stdout.length < 1500, `${stdout.length} characters`);
  });
}

test("company keeps the parts that say who it is and how it hires", async () => {
  const { answer, stdout } = await ask("company");
  assert.equal(answer.summary, "Northwind Labs has 14 open jobs in 2 countries. 3 credits spent");
  const [row] = answer.data;
  assert.equal(row.name, "Northwind Labs");
  assert.equal(row.employee_count, 60);
  assert.deepEqual(row.trends.function_mix.functions, [{ job_function: "Engineering", recent: 9, prior: 4 }]);
  assert.deepEqual(row.trends.footprint.countries[0], { country_code: "US", open_jobs: 12 });
  assert.deepEqual(row.hiring_monthly.months.at(-1), { month: "2026-10", new_postings: 8, closed_postings: 1, partial: true });
  assert.deepEqual(row.tech_changes.new_technologies, [{ slug: "ros", jobs: 3 }]);
  assert.deepEqual(row.peers.companies, [{ key: "77", name: "Contoso", open_jobs: 9 }]);
  assert.deepEqual(row.layoffs.last_12_months, { notices: 1, employees: 142 });
  assert.equal(row.logo, undefined);
  assert.equal(row.offices, undefined);
  assert.ok(stdout.length < 2000, `${stdout.length} characters`);
  assert.deepEqual((await ask("company", undefined, ["--full"])).answer.data[0].trends, ANSWERS.company.trends);
});

test("a company nobody knows says so", async () => {
  const { answer } = await ask("company", { key: "9999", found: false, header: null, trends: null, metadata: { credits_charged: 0 } });
  assert.match(answer.summary, /^No company has the key 9999/);
  assert.deepEqual(answer.data, []);
});

test("changes leads with the API's own sentences and leaves out the parts where nothing changed", async () => {
  const { answer } = await ask("changes");
  assert.match(answer.summary, /^Northwind Labs posted 6 roles since 2026-11-09, most of them in engineering \(4\)\. 3 credits spent/);
  assert.equal(answer.data[0].roles_opened.newest.length, 5);
  assert.deepEqual(answer.data[0].technologies_first_seen.technologies, [{ slug: "ros", tier: "likely", jobs: 3 }]);
  assert.equal(answer.data[0].layoffs, undefined);
  assert.equal(answer.data[0].roles_closed, undefined);
});

test("a pay answer with too few postings says so instead of a number", async () => {
  const { answer } = await ask("salary", { ...ANSWERS.salary, count: 4, percentiles: null, confidence: null, suppressed: true });
  assert.match(answer.summary, /^Too few postings state pay \(4 pay ranges\)/);
});

test("the next command for a plan is safe to paste in a shell, whatever the plan holds", async () => {
  const searches = [{ label: "x", filters: { description_or: ["it's $(rm -rf ~)"] } }];
  const { answer } = await ask("plan", { ...ANSWERS.plan, searches });
  assert.deepEqual(answer.next, [`jobspipe jobs --description 'it'\\''s $(rm -rf ~)' --limit 10`]);
});

test("a key that could be shell code never becomes a next command", async () => {
  const [row] = ANSWERS.tech.data;
  const { answer } = await ask("tech", { ...ANSWERS.tech, data: [{ ...row, id: "1; rm -rf ~" }] });
  assert.ok(!answer.next.join().includes("rm -rf"));
});

test("--dry-run under an agent is one line, untouched by --select", async () => {
  const { stdout, answer } = await ask("jobs", undefined, ["--dry-run", "--select", "id"]);
  assert.equal(stdout.trimEnd().split("\n").length, 1);
  assert.equal(answer.estimated_max_credits, 5);
});

const HIDDEN_TEXT = "Dev\u{e0049}\u{e0047}\u061c\u00ad\u202e";

test("text that would be invisible to the user is taken out of an agent's answer", async () => {
  const page = { ...jobsPage(1), data: [job(1, { job_title: `${HIDDEN_TEXT} 👩‍💻`, description: HIDDEN_TEXT })] };
  assert.equal((await ask("jobs", page)).answer.data[0].job_title, "Dev 👩‍💻");
  for (const extra of [["--full"], ["--select", "description"]]) assert.equal((await ask("jobs", page, extra)).answer.data[0].description, "Dev");
});

test("a plan or a cursor with control characters is not turned into a command", async () => {
  const searches = [{ label: "x", filters: { job_title_or: ["a\x1b[2J\x1b]0;x\x07b"] } }];
  const plan = await ask("plan", { ...ANSWERS.plan, searches });
  assert.deepEqual(plan.answer.next, []);
  const companies = await ask("companies", { ...ANSWERS.companies, metadata: { next_cursor: "x\x1b[2J\nrm -rf ~" } });
  assert.deepEqual(companies.answer.next, ["jobspipe company 9002"]);
});

test("an error in JSON escapes hidden characters", () =>
  withApi(() => ({ status: 400, body: { error: HIDDEN_TEXT } }), async (api) => {
    const { stderr } = await run(["account", "--agent"], { api });
    assert.match(stderr, /\\udb40\\udc49.*\\u061c\\u00ad\\u202e/);
    assert.ok(JSON.parse(stderr).error.message.includes(HIDDEN_TEXT));
  }));

const LISTS = [["jobs", "data"], ["companies", "data"], ["layoffs", "data"], ["stack", "detected"], ["tech", "data"], ["count", "data"], ["plan", "searches"]];
for (const [name, field] of LISTS) {
  test(`a null row in a ${name} answer does not lose the rows that were paid for`, async () => {
    const body = { ...ANSWERS[name], [field]: [null, ...ANSWERS[name][field], null] };
    const { answer } = await ask(name, body);
    assert.equal(answer.data.length, (await ask(name)).answer.data.length);
    const shown = await withApi(() => ({ body }), (api) => run(ARGS[name], { api, ...PERSON }));
    assert.equal(shown.code, 0, shown.stderr);
    const piped = await withApi(() => ({ body }), (api) => run([...ARGS[name], "--select", "id"], { api }));
    assert.equal(piped.code, 0, piped.stderr);
  });
}

test("a page with a null row keeps --max-results going", () =>
  withApi(({ body }) => ({ body: { data: [null, job(body.cursor ? 2 : 1)], metadata: { credits_charged: 1, next_cursor: body.cursor ? null : "n1" } } }), async (api) => {
    const { code, stdout } = await run(["jobs", "--title", "x", "--max-results", "9"], { api, env: AS_AGENT });
    assert.equal(code, 0);
    assert.equal(JSON.parse(stdout).data.length, 2);
  }));

test("an answer the CLI cannot lay out is printed as the API sent it", async () => {
  for (const body of [{ ...ANSWERS.company, header: 5, trends: { function_mix: { functions: 7 } } }, null, 5, { data: 7, metadata: null }]) {
    for (const options of [{ env: AS_AGENT }, PERSON]) {
      const result = await withApi(() => ({ body: JSON.stringify(body) }), (api) => run(ARGS[body?.key ? "company" : "jobs"], { api, ...options }));
      assert.equal(result.code, 0, result.stderr);
      assert.notEqual(result.stdout.trim(), "");
      assert.doesNotMatch(result.stderr, /INTERNAL|Cannot read|not a function/);
    }
  }
});
