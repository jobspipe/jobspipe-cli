import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { colorAllowed, failureMode, outputMode } from "../lib/mode.mjs";
import { AS_AGENT, run, withApi } from "./helpers.mjs";

const on = (...names) => Object.fromEntries(names.map((name) => [name, [true]]));
const MODES = [
  ["a person at a terminal", {}, {}, true, "human"],
  ["a pipe with no agent", {}, {}, false, "json"],
  ["an agent, which never has a terminal", {}, AS_AGENT, false, "agent"],
  ["an agent that has a terminal", {}, AS_AGENT, true, "agent"],
  ["a marker that is switched off", {}, { CLAUDECODE: "0" }, true, "human"],
  ["--agent in a terminal", on("agent"), {}, true, "agent"],
  ["--agent in a pipe", on("agent"), {}, false, "agent"],
  ["--json in a terminal", on("json"), {}, true, "json"],
  ["--json under an agent", on("json"), AS_AGENT, false, "json"],
  ["--jsonl under an agent", on("jsonl"), AS_AGENT, false, "json"],
  ["--output with --agent", { ...on("agent"), output: ["x.json"] }, {}, true, "json"],
];
for (const [name, flags, env, isTerminal, expected] of MODES) {
  test(`output for ${name} is ${expected}`, () => assert.equal(outputMode(flags, { env, isTerminal }), expected));
}

test("NO_COLOR and a dumb terminal mean no colour", () => {
  assert.equal(colorAllowed({ TERM: "xterm" }), true);
  assert.equal(colorAllowed({ TERM: "xterm", NO_COLOR: "1" }), false);
  assert.equal(colorAllowed({ TERM: "dumb" }), false);
});

test("a failure is JSON for --agent and for a detected agent, but not when the agent asked for plain --json", () => {
  const failure = (argv, env = {}) => failureMode(argv, { env, isTerminal: false });
  assert.equal(failure(["jobs", "--titel", "x"]), "text");
  assert.equal(failure(["jobs", "--agent", "--json"]), "json");
  assert.equal(failure(["jobs", "--titel", "x"], AS_AGENT), "json");
  assert.equal(failure(["jobs", "--json"], AS_AGENT), "text");
});

test("a detected agent gets JSON errors without passing --agent", () =>
  withApi(undefined, async (api) => {
    const result = await run(["jobs", "--titel", "rust"], { api, env: AS_AGENT });
    assert.equal(result.code, 2);
    assert.equal(JSON.parse(result.stderr).error.code, "INVALID_USAGE");
  }));

const PAGE = { data: [{ id: "a", description: "x\u001b[31m", company: null }], metadata: { next_cursor: null, field_coverage: { x: 1 } } };
test("piped output with no agent is the whole answer, byte for byte", () =>
  withApi(() => ({ body: PAGE }), async (api) => {
    const args = ["jobs", "--title", "rust"];
    assert.equal((await run(args, { api })).stdout, `${JSON.stringify(PAGE, null, 2)}\n`);
    assert.equal((await run([...args, "--json"], { api, env: AS_AGENT })).stdout, `${JSON.stringify(PAGE, null, 2)}\n`);
    assert.equal((await run([...args, "--json", "--agent"], { api })).stdout, `${JSON.stringify(PAGE)}\n`);
    assert.equal((await run([...args, "--jsonl"], { api, env: AS_AGENT })).stdout, `${JSON.stringify(PAGE.data[0])}\n`);
  }));
