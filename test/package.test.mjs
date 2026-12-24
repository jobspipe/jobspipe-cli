import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HELP } from "../bin/jobspipe.mjs";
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
