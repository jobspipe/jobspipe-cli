import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { clean, lookupCredits, resolveCompany, websiteHost } from "../lib/company.mjs";
import { withApi } from "./helpers.mjs";

const candidate = (over) => ({ key: "9002", name: "Stripe", domain: "stripe.com", jobs: 412, hq_country: "US", verified: true, ...over });
const suggesting = (candidates) => () => ({ body: { query: "x", candidates } });

function resolving(respond, text, extra = {}) {
  return withApi(respond, async (api) => {
    const context = { flags: { "base-url": [api.url] }, token: "jp_live_test", command: "brief", ...extra };
    const outcome = await resolveCompany(context, text).then((company) => ({ company }), (error) => ({ error }));
    return { ...outcome, calls: api.requests.map(({ url }) => url) };
  });
}

test("a key needs no lookup", async () => {
  for (const [text, key] of [["3837186692681720328", "3837186692681720328"], ["G-5493006MHB84DD0ZWV18", "g-5493006MHB84DD0ZWV18"]]) {
    const { company, calls } = await resolving(suggesting([]), text);
    assert.deepEqual(company, { key, credits: 0 });
    assert.deepEqual(calls, []);
  }
});

test("a name finds the one company called exactly that, for free", async () => {
  const others = [candidate({ key: "1", name: "Stripe Rentals", domain: null, verified: false })];
  const { company, calls } = await resolving(suggesting([candidate({ name: "Stripe, Inc." }), ...others]), " stripe ");
  assert.deepEqual(company, { key: "9002", name: "Stripe, Inc.", domain: "stripe.com", jobs: 412, credits: 0 });
  assert.deepEqual(calls, ["/v1/companies/suggest?q=stripe"]);
});

test("two companies with the same name are listed, not guessed", async () => {
  const twins = [candidate({ name: "Apollo", domain: "apollo.io" }), candidate({ key: "77", name: "Apollo Inc", domain: null, jobs: 1, hq_country: null })];
  const { error } = await resolving(suggesting(twins), "Apollo");
  assert.equal(error.exit, 2);
  assert.equal(error.code, "AMBIGUOUS_COMPANY");
  assert.deepEqual(error.lines, ["jobspipe brief 9002  Apollo, apollo.io, US, 412 open roles", "jobspipe brief 77  Apollo Inc, 1 open role"]);
  assert.deepEqual(error.details.candidates[1], { key: "77", name: "Apollo Inc", domain: null, jobs: 1, command: "jobspipe brief 77" });
});

test("a name that only starts like a company is confirmed first", async () => {
  const { error } = await resolving(suggesting([candidate({ name: "Northwind Labs" })]), "Northwind");
  assert.equal(error.code, "AMBIGUOUS_COMPANY");
  assert.match(error.lines.join(), /Northwind Labs/);
});

test("the listing is short and free of control codes", async () => {
  const many = Array.from({ length: 10 }, (_, i) => candidate({ key: `${i}`, name: `Evil\x1b[2J\u202e\n${i}` }));
  const { error } = await resolving(suggesting(many), "evil");
  assert.equal(error.details.candidates.length, 5);
  assert.equal(error.lines.length, 5);
  assert.doesNotMatch(error.lines.join(), /[\x1b\u202e\n]/);
  assert.match(error.lines[0], /Evil 0,/);
});

test("a name nobody has says so and costs nothing", async () => {
  const { error, calls } = await resolving(suggesting([]), "Nobody Ltd");
  assert.equal(error.exit, 1);
  assert.equal(error.code, "NOT_FOUND");
  assert.match(error.message, /open postings/);
  assert.equal(calls.length, 1);
});

test("a site address finds its confirmed company for free", async () => {
  for (const text of ["stripe.com", "https://www.Stripe.com/jobs", "careers.stripe.com", "ann@stripe.com"]) {
    const { company, calls } = await resolving(suggesting([candidate(), candidate({ key: "5", domain: "stripe.dev" })]), text);
    assert.equal(company.key, "9002", text);
    assert.deepEqual(calls, ["/v1/companies/suggest?q=stripe"]);
  }
});

const verified = (rows) => rows.map(([key, name, domain, jobs]) => candidate({ key, name, domain, jobs }));
const DELOITTE = verified([["11", "Deloitte", "deloitte.com", 51974], ["12", "Deloitte Legal", "deloitte.com", 22]]);
const MONZO = verified([["21", "Monzo", "monzo.com", 144], ["22", "monzo9", "monzo.com", 48]]);
const AMAZON = verified([["31", "Amazon", "amazon.jobs", 20431], ["32", "Amazon Web Services (AWS)", "aws.amazon.com", 9353], ["33", "Amazon Web Services", "amazon.com", 574], ["34", "Amazon Music", "music.amazon.com", 67]]);
const SIEMENS = verified([["41", "Siemens", "siemens.com", 5225], ["42", "Siemens Digital Industries Software", "sw.siemens.com", 446], ["43", "Siemens EDA (...)", "eda.sw.siemens.com", 342]]);

test("a website picks the company on that exact host, then the one named like it", async () => {
  const cases = [
    [DELOITTE, "deloitte.com", "11"],
    [MONZO, "monzo.com", "21"],
    [SIEMENS, "siemens.com", "41"],
    [SIEMENS, "https://www.siemens.com/jobs", "41"],
    [SIEMENS, "sw.siemens.com", "42"],
    [SIEMENS, "careers.siemens.com", "41"],
    [AMAZON, "aws.amazon.com", "32"],
    [AMAZON, "amazon.jobs", "31"],
    [verified([["51", "Bank of America", "bankofamerica.com", 9], ["52", "Bank of America Private Bank", "bankofamerica.com", 2]]), "bankofamerica.com", "51"],
  ];
  for (const [candidates, host, key] of cases) {
    const { company, error, calls } = await resolving(suggesting(candidates), host);
    assert.equal(company?.key, key, `${host}: ${error?.message}`);
    assert.equal(calls.length, 1, host);
  }
});

test("a company named unlike its host is taken when nobody else has the host's name", async () => {
  const { company } = await resolving(suggesting(verified([["61", "Acme Robotics", "acme.io", 5], ["62", "Acme Foods", "acmefoods.com", 9]])), "acme.io");
  assert.equal(company.key, "61");
});

test("a website that could be two companies is listed for free, never looked up", async () => {
  const cases = [
    [AMAZON, "amazon.com", ["31", "33"]],
    [AMAZON, "careers.amazon.com", ["31", "33"]],
    [DELOITTE.slice(1).concat(verified([["13", "Deloitte Digital", "deloitte.com", 4]])), "deloitte.com", ["12", "13"]],
    [SIEMENS.slice(1), "siemens.com", ["42", "43"]],
  ];
  for (const [candidates, host, keys] of cases) {
    const { error, calls } = await resolving(suggesting(candidates), host);
    assert.equal(error?.code, "AMBIGUOUS_COMPANY", host);
    assert.deepEqual(error.details.candidates.map(({ key }) => key), keys, host);
    assert.equal(calls.length, 1, host);
  }
});

test("a country's second level is not taken for the company", async () => {
  const { company, calls } = await resolving(suggesting([candidate({ domain: "tesco.co.uk" }), candidate({ key: "4", domain: "other.co.uk" })]), "jobs.tesco.co.uk");
  assert.equal(company.key, "9002");
  assert.deepEqual(calls, ["/v1/companies/suggest?q=tesco"]);
});

const record = { key: "3141", name: "X", domain: "x.com", metadata: { credits_charged: 3, credits_remaining: 90 } };

test("an unconfirmed domain is looked up at a price", async () => {
  const respond = ({ url }) => (url.includes("suggest") ? suggesting([candidate({ domain: "acme.io", verified: false })])() : { body: { ...record, domain: "acme.io" } });
  const { company, calls } = await resolving(respond, "acme.io");
  assert.deepEqual(company, { key: "3141", name: "X", domain: "acme.io", credits: 3, cost: { known: 3, unknown: 0 } });
  assert.deepEqual(calls, ["/v1/companies/suggest?q=acme", "/v1/companies/acme.io"]);
});

test("a one-letter site skips the suggestions, which need two characters", async () => {
  const { company, calls } = await resolving(() => ({ body: record }), "x.com");
  assert.equal(company.key, "3141");
  assert.deepEqual(calls, ["/v1/companies/x.com"]);
});

test("the paid lookup is not sent when it does not fit the budget", async () => {
  const { error, calls } = await resolving(suggesting([]), "acme.io", { lookupBudget: 2 });
  assert.equal(error.exit, 4);
  assert.equal(error.code, "CREDIT_LIMIT");
  assert.equal(calls.length, 1);
});

test("an unknown domain lists what the suggestions had", async () => {
  const miss = { status: 404, body: { error: "company_not_found", candidates: [] } };
  const respond = (candidates) => ({ url }) => (url.includes("suggest") ? suggesting(candidates)() : miss);
  const none = await resolving(respond([]), "acme.io");
  assert.equal(none.error.code, "NOT_FOUND");
  const some = await resolving(respond([candidate({ name: "Acme", domain: null, verified: false })]), "acme.io");
  assert.equal(some.error.code, "AMBIGUOUS_COMPANY");
});

test("a company with no postings behind it has no page to show", async () => {
  const { error } = await resolving(({ url }) => (url.includes("suggest") ? suggesting([])() : { body: { ...record, key: null } }), "acme.io");
  assert.equal(error.code, "NOT_FOUND");
  assert.match(error.message, /3 credits/);
});

test("a key the API should not send never reaches a command", async () => {
  const { error } = await resolving(suggesting([candidate({ key: "1; rm -rf ~", name: "Bad" }), candidate({ name: "Bad 2" })]), "Bad");
  assert.deepEqual(error.details.candidates.map(({ key }) => key), ["9002"]);
});

test("text no company could have is refused before any call", async () => {
  for (const text of ["", " ", "a", "?!", "x".repeat(101)]) {
    const { error, calls } = await resolving(suggesting([]), text);
    assert.equal(error.exit, 2, text);
    assert.deepEqual(calls, []);
  }
});

test("the dearest lookup is known before anything is sent", () => {
  assert.equal(lookupCredits("Stripe"), 0);
  assert.equal(lookupCredits("9002"), 0);
  assert.equal(lookupCredits("stripe.com"), 3);
});

test("only a plain web host is ever linked or put in a command", () => {
  assert.equal(websiteHost("https://Stripe.com/jobs"), "stripe.com");
  for (const bad of [null, "", "a b.com", "$(id).com", "x.com;id", "localhost", "-x.com", "javascript:alert(1)"]) assert.equal(websiteHost(bad), undefined, String(bad));
});

test("clean removes what could drive a terminal and keeps other scripts", () => {
  assert.equal(clean("\x1b]8;;http://evil\x07Acme\x1b[31m\u009b2J\r\n  東京\u200f\u0000"), "Acme 東京");
  assert.equal(clean(null), "");
  assert.equal(clean("a\u{e0049}\u061cb \ud800c 👩‍💻 می‌خواهم"), "ab c 👩‍💻 می‌خواهم");
});
