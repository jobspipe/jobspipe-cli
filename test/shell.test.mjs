import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { filterCommand, flagCommand, quote } from "../lib/shell.mjs";

test("a word that zsh would expand is quoted", () => {
  assert.equal(filterCommand("jobs", { job_title_or: ["=ls"] }), 'jobspipe jobs --title "=ls"');
  assert.equal(flagCommand("plan", ["=ls"], {}), 'jobspipe plan "=ls"');
  assert.equal(quote("a=b"), "a=b");
});

test("a suggested command reaches the program unchanged in sh, bash and zsh", () => {
  const values = ["=ls", "==", "!!", "it's", "$(id)", "`id`", 'a"b', "~/x", "a  b", "*", "\\", "漢字", "#x", "a&b;c", "-x", "{a,b}"];
  const command = filterCommand("jobs", { job_title_or: values });
  for (const shell of ["sh", "bash", "zsh"]) {
    const { stdout, error } = spawnSync(shell, ["-c", `jobspipe() { printf '%s\\n' "$@"; }\n${command}`], { encoding: "utf8" });
    if (error?.code === "ENOENT") continue;
    assert.deepEqual(stdout.split("\n").slice(1, -1).map((line) => line.replace(/^--title=/, "")).filter((line) => line !== "--title"), values, shell);
  }
});

for (const [name, text] of [["an escape code", "a\x1b[2Jb"], ["a line break", "a\nb"], ["a C1 code", "a\u009b2J"], ["hidden text", "a\u{e0049}"], ["a direction override", "a\u202eb"], ["a line separator", "a\u2028b"]]) {
  test(`a command that would need ${name} is not suggested`, () => {
    assert.equal(filterCommand("jobs", { job_title_or: [text] }), undefined);
    assert.equal(filterCommand("jobs", { job_title_or: ["ok"], cursor: text }), undefined);
    assert.equal(flagCommand("plan", [text], {}), undefined);
  });
}
