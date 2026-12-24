import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HELP, buildFilters, hintForStatus, parseArgs } from "../bin/jobspipe.mjs";

test("parseArgs separates command, repeatable values and boolean flags", () => {
  const { positionals, flags } = parseArgs([
    "jobs",
    "--title", "a",
    "--title", "b",
    "--remote",
    "--limit", "5",
  ]);
  assert.deepEqual(positionals, ["jobs"]);
  assert.deepEqual(flags.title, ["a", "b"]);
  assert.deepEqual(flags.remote, [true]);
  assert.deepEqual(flags.limit, ["5"]);
});

test("parseArgs treats -- as end of flags", () => {
  const { positionals } = parseArgs(["stack", "--", "--weird.com"]);
  assert.deepEqual(positionals, ["stack", "--weird.com"]);
});

test("buildFilters maps sugar flags to the API filter object", () => {
  const { flags } = parseArgs([
    "--title", "software engineer",
    "--exclude-title", "manager",
    "--description", "rust",
    "--country", "us",
    "--country", "gb",
    "--location", "Seattle",
    "--location", "WA",
    "--company-like", "acme",
    "--source", "greenhouse",
    "--exclude-source", "indeed",
    "--remote",
    "--max-age-days", "7",
    "--limit", "25",
    "--total",
  ]);
  assert.deepEqual(buildFilters(flags), {
    job_title_or: ["software engineer"],
    job_title_not: ["manager"],
    description_or: ["rust"],
    job_country_code_or: ["US", "GB"],
    job_location_or: ["Seattle", "WA"],
    company_name_partial_match_or: ["acme"],
    source_or: ["greenhouse"],
    source_not: ["indeed"],
    remote: true,
    posted_at_max_age_days: 7,
    limit: 25,
    include_total_results: true,
  });
});

test("buildFilters maps --region to region_or", () => {
  const { flags } = parseArgs(["--region", "US-NY", "--region", "CA-ON"]);
  assert.deepEqual(buildFilters(flags), { region_or: ["US-NY", "CA-ON"] });
});

test("buildFilters maps work arrangements and normalizes on-site spellings", () => {
  const { flags } = parseArgs(["--work-arrangement", "On-Site", "--work-arrangement", "hybrid"]);
  assert.deepEqual(buildFilters(flags), { work_arrangement_or: ["onsite", "hybrid"] });
});

test("buildFilters folds --hybrid and --onsite into work_arrangement_or without duplicates", () => {
  const { flags } = parseArgs(["--work-arrangement", "hybrid", "--hybrid", "--onsite"]);
  assert.deepEqual(buildFilters(flags), { work_arrangement_or: ["hybrid", "onsite"] });
});

test("buildFilters keeps --remote and --work-arrangement as separate filters", () => {
  const { flags } = parseArgs(["--remote", "--work-arrangement", "remote"]);
  assert.deepEqual(buildFilters(flags), { remote: true, work_arrangement_or: ["remote"] });
});

test("buildFilters honors --no-remote", () => {
  const { flags } = parseArgs(["--no-remote"]);
  assert.deepEqual(buildFilters(flags), { remote: false });
});

test("buildFilters returns an empty object with no flags", () => {
  assert.deepEqual(buildFilters({}), {});
});

test("--help lists every flag buildFilters maps", () => {
  for (const flag of ["--exclude-description", "--exclude-source", "--source", "--region", "--work-arrangement"]) {
    assert.ok(HELP.includes(flag), `help is missing ${flag}`);
  }
});

test("a 402 says the account is out of credits, not that a monthly request quota ran out", () => {
  assert.match(hintForStatus(402), /out of credits/);
  assert.doesNotMatch(hintForStatus(402), /monthly request quota/);
});

test("the CLI, its help and its skill docs use no em dashes or semicolons in prose", () => {
  const prose = (text) => text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  assert.ok(!HELP.includes("\u2014"), "help has an em dash");
  for (const file of ["SKILL.md", "README.md", "AGENTS.md", "reference/api.md"]) {
    const text = prose(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
    assert.ok(!text.includes("\u2014"), `${file} has an em dash`);
    assert.ok(!/;\s/.test(text), `${file} has a semicolon in prose`);
  }
});

test("the skill does not call a 402 a monthly request quota", () => {
  const skill = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
  assert.doesNotMatch(skill, /monthly request quota/);
});

test("the skill says a plan caps the page size, and the reference stops paging on a null next_cursor, not on a short page", () => {
  const [skill, reference] = ["SKILL.md", "reference/api.md"].map((name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
  for (const text of [skill, reference]) assert.doesNotMatch(text, /until fewer than `limit` rows return/);
  assert.match(skill, /plan caps `--limit`/);
  assert.match(reference, /until `metadata\.next_cursor` is null/);
});
