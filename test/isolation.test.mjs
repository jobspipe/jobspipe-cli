import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configDir } from "../lib/files.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));

test("code run inside a test has a private config folder, not the one of the person running it", () => {
  assert.ok(configDir().startsWith(tmpdir()), configDir());
  assert.notEqual(homedir(), userInfo().homedir);
  assert.ok(!configDir().startsWith(join(userInfo().homedir, ".config")));
});

test("every test file is isolated before it loads anything else", () => {
  assert.match(readFileSync(join(HERE, "helpers.mjs"), "utf8"), /^import "\.\/isolate\.mjs";/);
  for (const name of readdirSync(HERE).filter((file) => file.endsWith(".test.mjs"))) {
    assert.match(readFileSync(join(HERE, name), "utf8"), /^import "\.\/isolate\.mjs";/, name);
  }
});

test("no test hands its own folders to a command it starts", () => {
  for (const name of readdirSync(HERE).filter((file) => file.endsWith(".mjs") && file !== "isolate.mjs" && file !== "isolation.test.mjs")) {
    assert.doesNotMatch(readFileSync(join(HERE, name), "utf8"), /process\.env\.(HOME|USERPROFILE|APPDATA)|userInfo|homedir/, name);
  }
});
