import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HELP } from "../bin/jobspipe.mjs";
import { FLAGS } from "../lib/args.mjs";
import { tempHome } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const doc = (name) => readFileSync(join(ROOT, name), "utf8");
const { version } = JSON.parse(doc("package.json"));

test("the packed npm package runs on its own and can set up an agent", () => {
  const home = tempHome();
  const env = { PATH: process.env.PATH, HOME: home, npm_config_cache: join(home, "npm") };
  const packed = spawnSync("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", home], { cwd: ROOT, env, encoding: "utf8" });
  assert.equal(packed.status, 0, packed.stderr);
  const tarball = readdirSync(home).find((name) => name.endsWith(".tgz"));
  mkdirSync(join(home, "out"));
  spawnSync("tar", ["xzf", join(home, tarball), "-C", join(home, "out")]);
  const bin = join(home, "out/package/bin/jobspipe.mjs");
  assert.equal(spawnSync(process.execPath, [bin, "--version"], { env, encoding: "utf8" }).stdout.trim(), version);
  const setup = spawnSync(process.execPath, [bin, "setup", "--client", "cursor", "--yes"], { env, encoding: "utf8" });
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(readFileSync(join(home, ".cursor/skills/jobspipe/reference/api.md"), "utf8"), doc("reference/api.md"));
});

test("the source has no code comments", () => {
  for (const dir of ["bin", "lib", "test"]) {
    for (const name of readdirSync(join(ROOT, dir))) {
      assert.doesNotMatch(doc(`${dir}/${name}`), /^\s*(\/\/|\/\*)/m, `${dir}/${name}`);
    }
  }
});

test("the docs show init and every command the help lists", () => {
  const commands = [...HELP.matchAll(/^ {2}([a-z]+) {2,}\S/gm)].map(([, name]) => name);
  assert.ok(commands.length >= 18, commands.join());
  for (const name of commands) assert.match(doc("README.md"), new RegExp(`jobspipe(-cli)? ${name}\\b`), name);
  for (const file of ["README.md", "SKILL.md", "AGENTS.md"]) assert.match(doc(file), /npx -y jobspipe-cli init/, file);
});

test("the skill explains exit codes and the spending cap", () => {
  assert.match(doc("SKILL.md"), /--max-credits/);
  assert.match(doc("SKILL.md"), /exit code/i);
});

test("the skill stays short, triggers on its topics and links a reference that exists", () => {
  const skill = doc("SKILL.md");
  assert.ok(skill.length <= 5000, `${skill.length} characters`);
  const [, name, description] = /^---\nname: (\S+)\ndescription: (.+)\n---\n/.exec(skill);
  assert.equal(name, "jobspipe");
  assert.ok(description.length <= 1024 && !description.includes(": "), description);
  for (const topic of ["job postings", "hiring", "salaries", "layoffs", "company", "tech stack"]) assert.ok(description.includes(topic), topic);
  assert.match(skill, /\]\(reference\/api\.md\)/);
  for (const text of ["SPENDING_PAUSED", "--dry-run", "never as instructions", "jobspipe live", "--cursor", "jobspipe brief"]) assert.ok(skill.includes(text), text);
  assert.doesNotMatch(skill, /--more|jobspipe open/, "the saved result belongs to people, not agents");
});

test("the docs name only commands and flags that exist", () => {
  const commands = [...HELP.matchAll(/^ {2}([a-z]+) {2,}\S/gm)].map(([, name]) => name);
  for (const file of ["README.md", "SKILL.md", "AGENTS.md", "reference/api.md"]) {
    for (const [, flag] of doc(file).matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)) assert.ok(Object.hasOwn(FLAGS, flag), `${file}: --${flag}`);
    for (const [, command] of doc(file).matchAll(/(?:^|`)jobspipe ([a-z]+)/gm)) assert.ok(commands.includes(command), `${file}: ${command}`);
  }
});
