import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { AS_AGENT, run, withApi } from "./helpers.mjs";

const COMPANY = { key: "9002", name: "Stripe", domain: "stripe.com", jobs: 412, hq_country: "US", verified: true };
const PAGE = {
  key: "9002",
  found: true,
  header: { key: "9002", kind: "company", name: "Stripe", domain: "stripe.com", open_jobs: 412, countries: 18 },
  metadata: { sections: ["header"], credits_charged: 3, credits_remaining: 51170 },
};
const respond = ({ url }) => ({ body: url.startsWith("/v1/companies/suggest") ? { candidates: [COMPANY] } : PAGE });

test("a detected agent gets the short brief without asking for it", () =>
  withApi(respond, async (api) => {
    const { code, stdout, stderr } = await run(["brief", "Stripe"], { api, env: AS_AGENT });
    assert.equal(code, 0, stderr);
    assert.match(stdout.split("\n")[0], /^\{"summary":"Stripe \(stripe\.com\) has 412 open roles/);
    assert.equal(JSON.parse(stdout).metadata.credits_charged, 3);
  }));

test("a script that pipes the brief gets the page as the API sent it", () =>
  withApi(respond, async (api) => {
    const { code, stdout, stderr } = await run(["brief", "Stripe"], { api });
    assert.equal(code, 0, stderr);
    assert.equal(JSON.parse(stdout).header.open_jobs, 412);
  }));

test("the brief is listed in the help", async () => {
  const { stdout } = await run(["--help"]);
  assert.match(stdout, /Look closer:\n(?: {2}.*\n)* {2}brief +one company on one page/);
});
