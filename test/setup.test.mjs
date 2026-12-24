import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run, tempHome } from "./helpers.mjs";
import { newPicker, pressKey } from "../lib/picker.mjs";

const SKILL = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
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
  for (const path of [".claude/skills", ".agents/skills", ".cursor/skills"]) assert.equal(read(home, `${path}/jobspipe/SKILL.md`), SKILL);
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
  ]);
});

test("setup refresh updates an old skill and does not bring back a deleted one", async () => {
  const home = homeWith(".claude", ".cursor");
  await setup(home, "--yes");
  const old = "old release";
  const statePath = join(home, ".config/jobspipe/managed.json");
  const { createHash } = await import("node:crypto");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const key = Object.keys(state).find((name) => name.includes(".claude/skills"));
  state[key].hash = createHash("sha256").update(old).digest("hex");
  writeFileSync(statePath, JSON.stringify(state));
  put(home, ".claude/skills/jobspipe/SKILL.md", old);
  const { rmSync } = await import("node:fs");
  rmSync(join(home, ".cursor/skills/jobspipe"), { recursive: true });
  const result = await setup(home, "refresh", "--yes");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read(home, ".claude/skills/jobspipe/SKILL.md"), SKILL);
  assert.ok(!existsSync(join(home, ".cursor/skills/jobspipe")));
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
