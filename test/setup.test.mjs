import "./isolate.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run, tempHome } from "./helpers.mjs";
import { newPicker, pressKey } from "../lib/picker.mjs";
import { isPublished } from "../lib/published.mjs";

const SKILL = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
const REFERENCE = readFileSync(new URL("../reference/api.md", import.meta.url), "utf8");
const MCP_URL = "https://mcp.jobspipe.dev/mcp";

function put(home, path, text = "") {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function read(home, path) {
  return readFileSync(join(home, path), "utf8");
}

function homeWith(...dirs) {
  const home = tempHome();
  for (const dir of dirs) mkdirSync(join(home, dir), { recursive: true });
  return home;
}

function snapshot(home) {
  const files = readdirSync(home, { recursive: true }).map(String).filter((path) => lstatSync(join(home, path)).isFile());
  return Object.fromEntries(files.filter((path) => !path.startsWith(".config/jobspipe")).sort().map((path) => [path, read(home, path)]));
}

const bare = { PATH: "/usr/bin:/bin" };
const setup = (home, ...args) => run(["setup", ...args], { home, key: null, env: bare });
const init = (home, ...args) => run(["init", ...args], { home, key: null, env: bare });

test("setup --yes adds the skill and the hosted MCP server to every agent it finds", async () => {
  const home = homeWith(".claude", ".codex", ".cursor");
  const result = await setup(home, "--yes");
  assert.equal(result.code, 0, result.stderr);
  for (const path of [".claude/skills", ".agents/skills", ".cursor/skills"]) {
    assert.equal(read(home, `${path}/jobspipe/SKILL.md`), SKILL);
    assert.equal(read(home, `${path}/jobspipe/reference/api.md`), REFERENCE);
  }
  assert.deepEqual(JSON.parse(read(home, ".claude.json")), { mcpServers: { jobspipe: { type: "http", url: MCP_URL } } });
  assert.deepEqual(JSON.parse(read(home, ".cursor/mcp.json")), { mcpServers: { jobspipe: { url: MCP_URL } } });
  assert.match(read(home, ".codex/config.toml"), /\[mcp_servers\.jobspipe\]\nurl = "https:\/\/mcp\.jobspipe\.dev\/mcp"/);
  assert.ok(!existsSync(join(home, ".codeium")));
});

const SHAPES = [
  ["gemini", ".gemini/settings.json", { mcpServers: { jobspipe: { httpUrl: MCP_URL } } }],
  ["opencode", ".config/opencode/opencode.json", { mcp: { jobspipe: { type: "remote", url: MCP_URL, enabled: true } } }],
  ["copilot", ".copilot/mcp-config.json", { mcpServers: { jobspipe: { type: "http", url: MCP_URL, tools: ["*"] } } }],
  ["windsurf", ".codeium/windsurf/mcp_config.json", { mcpServers: { jobspipe: { serverUrl: MCP_URL } } }],
  ["cline", ".cline/data/settings/cline_mcp_settings.json", { mcpServers: { jobspipe: { type: "streamableHttp", url: MCP_URL } } }],
];
for (const [client, path, expected] of SHAPES) {
  test(`setup writes the remote server the way ${client} reads it`, async () => {
    const home = tempHome();
    const result = await setup(home, "--client", client, "--yes");
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(read(home, path)), expected);
  });
}

test("CLAUDE_CONFIG_DIR moves everything Claude Code reads", async () => {
  const home = homeWith("alt");
  const result = await run(["setup", "--client", "claude-code", "--rules", "--yes"], { home, key: null, env: { ...bare, CLAUDE_CONFIG_DIR: join(home, "alt") } });
  assert.equal(result.code, 0, result.stderr);
  for (const path of ["alt/skills/jobspipe/SKILL.md", "alt/.claude.json", "alt/CLAUDE.md"]) assert.ok(existsSync(join(home, path)), path);
  assert.ok(!existsSync(join(home, ".claude")));
});

test("the rule is only written with --rules, and keeps the person's own text", async () => {
  const home = homeWith(".claude");
  put(home, ".claude/CLAUDE.md", "Be brief.");
  await setup(home, "--yes");
  assert.equal(read(home, ".claude/CLAUDE.md"), "Be brief.");
  await setup(home, "--yes", "--rules");
  assert.match(read(home, ".claude/CLAUDE.md"), /^Be brief\.\n<!-- jobspipe:start -->\n.*jobspipe.*\n<!-- jobspipe:end -->\n$/s);
  assert.ok(read(home, ".claude/CLAUDE.md").length < 700);
});

test("--no-mcp installs the skill only", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes", "--no-mcp");
  assert.ok(existsSync(join(home, ".claude/skills/jobspipe/SKILL.md")));
  assert.ok(!existsSync(join(home, ".claude.json")));
});

test("--dry-run names every file and writes none", async () => {
  const home = homeWith(".claude", ".codex");
  const result = await setup(home, "--dry-run", "--rules");
  assert.equal(result.code, 0, result.stderr);
  for (const path of [".claude/skills/jobspipe/SKILL.md", ".claude.json", ".claude/CLAUDE.md", ".codex/config.toml"]) assert.ok(result.stdout.includes(path), path);
  assert.deepEqual(snapshot(home), {});
});

test("without a terminal, setup changes nothing unless --yes is passed", async () => {
  const home = homeWith(".claude");
  const result = await setup(home);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--yes/);
  assert.deepEqual(snapshot(home), {});
});

test("an unknown client is refused by name", async () => {
  const result = await setup(tempHome(), "--client", "claude-cod", "--yes");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /claude-cod.*claude-code/s);
});

test("setup then undo gives every file back byte for byte", async () => {
  const home = homeWith(".claude", ".codex", ".cursor");
  put(home, ".claude/CLAUDE.md", "Mine, no newline");
  put(home, ".codex/AGENTS.md", "Mine too\n");
  put(home, ".codex/config.toml", 'model = "x"\n[mcp_servers.other]\ncommand = "y"');
  put(home, ".claude.json", '{\n  "numStartups": 3,\n  "mcpServers": {\n    "other": {\n      "command": "y"\n    }\n  }\n}\n');
  const before = snapshot(home);
  assert.equal((await setup(home, "--yes", "--rules")).code, 0);
  assert.notDeepEqual(snapshot(home), before);
  const undone = await setup(home, "undo", "--yes");
  assert.equal(undone.code, 0, undone.stderr);
  assert.deepEqual(snapshot(home), before);
  assert.ok(!existsSync(join(home, ".claude/skills/jobspipe")));
});

test("undo keeps edits made to the same files after setup", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes", "--rules");
  const config = JSON.parse(read(home, ".claude.json"));
  put(home, ".claude.json", JSON.stringify({ ...config, theme: "dark" }, null, 2));
  put(home, ".claude/CLAUDE.md", `${read(home, ".claude/CLAUDE.md")}Added later\n`);
  await setup(home, "undo", "--yes");
  assert.deepEqual(JSON.parse(read(home, ".claude.json")), { theme: "dark" });
  assert.equal(read(home, ".claude/CLAUDE.md"), "Added later\n");
});

test("undo for one agent keeps a skill another agent shares", async () => {
  const home = tempHome();
  await setup(home, "--client", "codex,goose", "--yes");
  await setup(home, "undo", "--client", "codex", "--yes");
  assert.ok(existsSync(join(home, ".agents/skills/jobspipe/SKILL.md")));
  assert.ok(!existsSync(join(home, ".codex/config.toml")));
  await setup(home, "undo", "--client", "goose", "--yes");
  assert.ok(!existsSync(join(home, ".agents/skills/jobspipe/SKILL.md")));
});

test("setup twice changes nothing the second time", async () => {
  const home = homeWith(".claude", ".codex");
  await setup(home, "--yes", "--rules");
  const first = snapshot(home);
  const again = await setup(home, "--yes", "--rules");
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /up to date/i);
  assert.deepEqual(snapshot(home), first);
});

const LEFT_ALONE = [
  ["a skill it did not install", ".claude/skills/jobspipe/SKILL.md", "my own skill", /did not install/],
  ["a server the person added under another name", ".claude.json", `{"mcpServers":{"jp":{"type":"http","url":"${MCP_URL}"}}}`, /already connected/],
  ["a config it cannot parse", ".claude.json", '{ "a": 1, // note\n }', /not plain JSON/],
];
for (const [name, path, text, reason] of LEFT_ALONE) {
  test(`setup leaves ${name} alone, says why, and still does the rest`, async () => {
    const home = homeWith(".claude", ".cursor");
    put(home, path, text);
    const result = await setup(home, "--yes");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(read(home, path), text);
    assert.match(result.stdout, reason);
    assert.ok(existsSync(join(home, ".cursor/mcp.json")));
  });
}

test("setup does not write through a symlinked instructions file", async () => {
  const home = homeWith(".claude");
  const target = put(home, "dotfiles/CLAUDE.md", "shared\n");
  symlinkSync(target, join(home, ".claude/CLAUDE.md"));
  const result = await setup(home, "--yes", "--rules");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /symlink/);
  assert.equal(readFileSync(target, "utf8"), "shared\n");
});

test("a skill the person edited is not replaced or removed", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes");
  put(home, ".claude/skills/jobspipe/SKILL.md", "edited");
  assert.match((await setup(home, "--yes")).stdout, /edited/);
  assert.match((await setup(home, "undo", "--yes")).stdout, /edited/);
  assert.equal(read(home, ".claude/skills/jobspipe/SKILL.md"), "edited");
});

test("setup keeps the permissions of a file it edits", async () => {
  const home = homeWith(".claude");
  chmodSync(put(home, ".claude.json", "{}"), 0o600);
  await setup(home, "--yes");
  assert.equal(statSync(join(home, ".claude.json")).mode & 0o777, 0o600);
});

test("a write that fails puts back the files already written", { skip: process.getuid?.() === 0 }, async () => {
  const home = homeWith(".claude", ".cursor");
  chmodSync(join(home, ".cursor"), 0o500);
  const result = await setup(home, "--yes");
  chmodSync(join(home, ".cursor"), 0o700);
  assert.equal(result.code, 1);
  assert.deepEqual(snapshot(home), {});
});

test("setup status lists what is installed and what changed since", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes");
  put(home, ".claude/skills/jobspipe/SKILL.md", "edited");
  const { items } = JSON.parse((await setup(home, "status", "--json")).stdout);
  assert.deepEqual(items.map(({ clients, kind, state }) => ({ clients, kind, state })), [
    { clients: ["claude-code"], kind: "mcp", state: "installed" },
    { clients: ["claude-code"], kind: "skill", state: "changed" },
    { clients: ["claude-code"], kind: "reference", state: "installed" },
  ]);
});

test("setup refresh updates an old skill and does not bring back a deleted one", async () => {
  const home = homeWith(".claude", ".cursor");
  await setup(home, "--yes");
  const old = "old release";
  const statePath = join(home, ".config/jobspipe/managed.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const key = Object.keys(state).find((name) => name.includes(".claude/skills"));
  state[key].hash = createHash("sha256").update(old).digest("hex");
  writeFileSync(statePath, JSON.stringify(state));
  put(home, ".claude/skills/jobspipe/SKILL.md", old);
  rmSync(join(home, ".cursor/skills/jobspipe"), { recursive: true });
  const result = await setup(home, "refresh", "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read(home, ".claude/skills/jobspipe/SKILL.md"), SKILL);
  assert.ok(!existsSync(join(home, ".cursor/skills/jobspipe")));
});

const CLAUDE_SKILL = ".claude/skills/jobspipe";
const SHARED_SKILL = ".agents/skills/jobspipe";

function installedBy03(home, dir, clients) {
  const old = "the skill as 0.3 wrote it";
  const path = put(home, `${dir}/SKILL.md`, old);
  const record = { kind: "skill", path, hash: createHash("sha256").update(old).digest("hex"), clients, created: true };
  put(home, ".config/jobspipe/managed.json", JSON.stringify({ [`skill|${path}`]: record }));
}

test("setup refresh gives a skill installed by 0.3 its reference, and undo removes both", async () => {
  const home = homeWith(".claude");
  installedBy03(home, CLAUDE_SKILL, ["claude-code"]);
  const result = await setup(home, "refresh", "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read(home, `${CLAUDE_SKILL}/SKILL.md`), SKILL);
  assert.equal(read(home, `${CLAUDE_SKILL}/reference/api.md`), REFERENCE);
  assert.match((await setup(home, "refresh", "--yes")).stdout, /up to date/i);
  assert.equal((await setup(home, "undo", "--yes")).code, 0);
  assert.ok(!existsSync(join(home, CLAUDE_SKILL)));
});

test("undo on an install by 0.3 that was never refreshed still removes it", async () => {
  const home = homeWith(".claude");
  installedBy03(home, CLAUDE_SKILL, ["claude-code"]);
  assert.equal((await setup(home, "undo", "--yes")).code, 0);
  assert.ok(!existsSync(join(home, CLAUDE_SKILL)));
});

for (const args of [["refresh"], ["--client", "codex"]]) {
  test(`setup ${args.join(" ")} keeps the new reference for every agent that shares the skill`, async () => {
    const home = tempHome();
    installedBy03(home, SHARED_SKILL, ["codex", "goose"]);
    await setup(home, ...args, "--yes");
    await setup(home, "undo", "--client", "codex", "--yes");
    assert.equal(read(home, `${SHARED_SKILL}/reference/api.md`), REFERENCE);
    await setup(home, "undo", "--client", "goose", "--yes");
    assert.ok(!existsSync(join(home, SHARED_SKILL)));
  });
}

test("refresh does not bring back a reference the person deleted", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes");
  rmSync(join(home, CLAUDE_SKILL, "reference"), { recursive: true });
  await setup(home, "refresh", "--yes");
  assert.ok(!existsSync(join(home, CLAUDE_SKILL, "reference")));
});

test("a skill that setup leaves alone gets no reference next to it", async () => {
  const home = homeWith(".claude");
  put(home, `${CLAUDE_SKILL}/SKILL.md`, "my own skill");
  await setup(home, "--yes");
  assert.ok(!existsSync(join(home, CLAUDE_SKILL, "reference")));
});

test("undo leaves files the person added next to the skill", async () => {
  const home = homeWith(".claude");
  await setup(home, "--yes");
  put(home, `${CLAUDE_SKILL}/reference/notes.md`, "mine");
  await setup(home, "undo", "--yes");
  assert.deepEqual(snapshot(home), { [`${CLAUDE_SKILL}/reference/notes.md`]: "mine" });
});

function fakeNpm(home, exit = 0) {
  chmodSync(put(home, "bin/npm", `#!/bin/sh\necho "$@" >> "${home}/npm.log"\nexit ${exit}\n`), 0o755);
  return { PATH: `${join(home, "bin")}:/usr/bin:/bin` };
}

test("init installs the command with npm, then sets up the agents", async () => {
  const home = homeWith(".claude");
  const result = await run(["init", "--yes"], { home, key: null, env: fakeNpm(home) });
  assert.equal(result.code, 0, result.stderr);
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(read(home, "npm.log").trim(), `install -g jobspipe-cli@${version}`);
  assert.ok(existsSync(join(home, ".claude/skills/jobspipe/SKILL.md")));
  assert.match(result.stdout, /\/mcp/);
});

test("init still sets up the agents when npm fails, and says how to run the CLI", async () => {
  const home = homeWith(".claude");
  const result = await run(["init", "--yes"], { home, key: null, env: fakeNpm(home, 1) });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /npx -y jobspipe-cli/);
  assert.ok(existsSync(join(home, ".claude/skills/jobspipe/SKILL.md")));
});

test("init --skip-install does not call npm, and --dry-run only mentions it", async () => {
  const home = homeWith(".claude");
  const env = fakeNpm(home);
  await run(["init", "--yes", "--skip-install"], { home, key: null, env });
  const dry = await run(["init", "--dry-run"], { home, key: null, env });
  assert.match(dry.stdout, /npm install -g jobspipe-cli/);
  assert.ok(!existsSync(join(home, "npm.log")));
});

test("init with no agent on the computer names the ones it supports", async () => {
  const result = await init(tempHome(), "--yes", "--skip-install");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /no .*agent.*--client/is);
});

const ROWS = [
  { id: "claude-code", label: "Claude Code", on: true, files: ["~/.claude.json"] },
  { id: "rules", label: "Prefer JobsPipe", on: false, files: [] },
];
const press = (keys) => keys.reduce(pressKey, newPicker(ROWS));

test("the picker toggles, and moves without leaving the list", () => {
  assert.deepEqual(press(["space", "down", "down", "space"]).rows.map((row) => row.on), [false, true]);
});

test("the picker ends as accepted on enter and cancelled on q, escape or ctrl-c", () => {
  assert.equal(press(["enter"]).outcome, "accept");
  for (const key of ["q", "escape", "ctrl-c"]) assert.equal(press([key]).outcome, "cancel");
});

test("init without a terminal says why the setup screen did not open and what to run instead", async () => {
  const home = tempHome();
  mkdirSync(join(home, ".claude"));
  const result = await run(["init", "--skip-install"], { home });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not an interactive terminal/);
  assert.match(result.stderr, /terminal window/);
  assert.match(result.stderr, /--dry-run/);
  assert.match(result.stderr, /--yes/);
});

const PUBLISHED_SKILL = readFileSync(new URL("../fixtures/published-skill-0.1.md", import.meta.url), "utf8");

test("setup updates an unedited copy of a skill we published, adds its reference, and says so", async () => {
  const home = homeWith(".codex");
  put(home, `${SHARED_SKILL}/SKILL.md`, PUBLISHED_SKILL);
  assert.match((await setup(home, "--dry-run")).stdout, /SKILL\.md {2}\(replaces an older JobsPipe version\)/);
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), PUBLISHED_SKILL);
  const result = await setup(home, "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /replaces an older JobsPipe version/);
  assert.doesNotMatch(result.stdout, /alone/);
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), SKILL);
  assert.equal(read(home, `${SHARED_SKILL}/reference/api.md`), REFERENCE);
});

test("init updates an older published skill too", async () => {
  const home = homeWith(".codex");
  put(home, `${SHARED_SKILL}/SKILL.md`, PUBLISHED_SKILL);
  const result = await init(home, "--yes", "--skip-install");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), SKILL);
});

test("an older published skill with one edit is left alone, with how to replace it", async () => {
  const home = homeWith(".codex");
  const edited = `${PUBLISHED_SKILL}my own line\n`;
  put(home, `${SHARED_SKILL}/SKILL.md`, edited);
  const result = await setup(home, "--yes");
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), edited);
  assert.match(result.stdout, /did not install.*delete it and run setup again/);
  assert.ok(!existsSync(join(home, SHARED_SKILL, "reference")));
});

test("undo puts the older published skill back byte for byte, also after a refresh", async () => {
  const home = homeWith(".codex");
  put(home, `${SHARED_SKILL}/SKILL.md`, PUBLISHED_SKILL);
  put(home, `${SHARED_SKILL}/bin/jobspipe.mjs`, "old command");
  const before = snapshot(home);
  await setup(home, "--yes");
  await setup(home, "refresh", "--yes");
  const result = await setup(home, "undo", "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Remove skill for codex.*SKILL\.md {2}\(puts the older version back\)/);
  assert.deepEqual(snapshot(home), before);
});

test("two agents that reach one older skill through a linked folder both get the update, and undo restores it", async () => {
  const home = homeWith(".claude/skills", ".codex");
  put(home, `${SHARED_SKILL}/SKILL.md`, PUBLISHED_SKILL);
  symlinkSync("../../.agents/skills/jobspipe", join(home, CLAUDE_SKILL));
  const result = await setup(home, "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read(home, `${CLAUDE_SKILL}/SKILL.md`), SKILL);
  assert.ok(lstatSync(join(home, CLAUDE_SKILL)).isSymbolicLink());
  const undone = await setup(home, "undo", "--yes");
  assert.equal(undone.code, 0, undone.stderr);
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), PUBLISHED_SKILL);
  assert.ok(!existsSync(join(home, SHARED_SKILL, "reference")));
  assert.ok(lstatSync(join(home, CLAUDE_SKILL)).isSymbolicLink());
});

test("a skill that another installer took back to an older published version is updated again", async () => {
  const home = homeWith(".codex");
  await setup(home, "--yes");
  put(home, `${SHARED_SKILL}/SKILL.md`, PUBLISHED_SKILL);
  await setup(home, "--yes");
  assert.equal(read(home, `${SHARED_SKILL}/SKILL.md`), SKILL);
});

test("published files are known by content, whatever their line endings, so the next version can replace this one", () => {
  assert.ok(isPublished("skill", PUBLISHED_SKILL));
  assert.ok(isPublished("skill", PUBLISHED_SKILL.replaceAll("\n", "\r\n")));
  assert.ok(!isPublished("skill", "my own skill"));
  assert.ok(isPublished("skill", SKILL), "add this SKILL.md to lib/published.mjs");
  assert.ok(isPublished("reference", REFERENCE), "add this reference/api.md to lib/published.mjs");
});
