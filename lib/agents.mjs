import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { findOnPath } from "./files.mjs";

const URL = "https://mcp.jobspipe.dev/mcp";

function fromEnv(name, fallback) {
  const value = process.env[name];
  return value && isAbsolute(value) ? value : fallback;
}

const skillIn = (dir) => join(dir, "skills", "jobspipe", "SKILL.md");
const json = (path, entry, parent = "mcpServers") => ({ format: "json", path, parent, entry });

export function agentTable() {
  const home = homedir();
  const config = fromEnv("XDG_CONFIG_HOME", join(home, ".config"));
  const claude = fromEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
  const claudeJson = join(fromEnv("CLAUDE_CONFIG_DIR", home), ".claude.json");
  const codex = fromEnv("CODEX_HOME", join(home, ".codex"));
  const gemini = join(fromEnv("GEMINI_CLI_HOME", home), ".gemini");
  const opencode = join(config, "opencode");
  const goose = join(config, "goose");
  const cline = fromEnv("CLINE_DIR", join(home, ".cline"));
  const pi = fromEnv("PI_CODING_AGENT_DIR", join(home, ".pi", "agent"));
  const hermes = fromEnv("HERMES_HOME", join(home, ".hermes"));
  const openclaw = fromEnv("OPENCLAW_STATE_DIR", join(fromEnv("OPENCLAW_HOME", home), ".openclaw"));
  const cursor = join(home, ".cursor");
  const copilot = join(home, ".copilot");
  const windsurf = join(home, ".codeium", "windsurf");
  const sharedSkill = skillIn(join(home, ".agents"));

  return [
    { name: "claude-code", label: "Claude Code", binary: "claude", found: claude, skill: skillIn(claude), rule: join(claude, "CLAUDE.md"), mcp: json(claudeJson, { type: "http", url: URL }), signIn: "run /mcp and authenticate" },
    { name: "codex", label: "Codex", binary: "codex", found: codex, skill: sharedSkill, rule: join(codex, "AGENTS.md"), mcp: { format: "toml", path: join(codex, "config.toml") }, signIn: "codex mcp login jobspipe" },
    { name: "cursor", label: "Cursor", binary: "cursor", found: cursor, skill: skillIn(cursor), mcp: json(join(cursor, "mcp.json"), { url: URL }), signIn: "Settings, MCP, sign in" },
    { name: "gemini", label: "Gemini CLI", binary: "gemini", found: join(gemini, "settings.json"), skill: skillIn(gemini), rule: join(gemini, "GEMINI.md"), mcp: json(join(gemini, "settings.json"), { httpUrl: URL }), signIn: "run /mcp auth jobspipe" },
    { name: "opencode", label: "OpenCode", binary: "opencode", found: opencode, skill: skillIn(opencode), rule: join(opencode, "AGENTS.md"), mcp: json(join(opencode, "opencode.json"), { type: "remote", url: URL, enabled: true }, "mcp"), signIn: "opencode mcp auth jobspipe" },
    { name: "copilot", label: "GitHub Copilot CLI", binary: "copilot", found: copilot, skill: skillIn(copilot), mcp: json(join(copilot, "mcp-config.json"), { type: "http", url: URL, tools: ["*"] }) },
    { name: "windsurf", label: "Windsurf", binary: "windsurf", found: windsurf, skill: skillIn(windsurf), mcp: json(join(windsurf, "mcp_config.json"), { serverUrl: URL }) },
    { name: "cline", label: "Cline", binary: "cline", found: cline, skill: skillIn(cline), mcp: json(join(fromEnv("CLINE_DATA_DIR", join(cline, "data")), "settings", "cline_mcp_settings.json"), { type: "streamableHttp", url: URL }) },
    { name: "goose", label: "Goose", found: goose, skill: sharedSkill, rule: join(goose, ".goosehints") },
    { name: "pi", label: "Pi", binary: "pi", found: pi, skill: skillIn(pi), rule: join(pi, "AGENTS.md") },
    { name: "hermes", label: "Hermes", binary: "hermes", found: hermes, skill: skillIn(hermes) },
    { name: "openclaw", label: "OpenClaw", binary: "openclaw", found: openclaw, skill: skillIn(openclaw) },
    { name: "agy", label: "Antigravity CLI", binary: "agy", found: join(home, ".gemini", "antigravity-cli"), skill: skillIn(join(home, ".gemini", "config")) },
  ];
}

export function detectAgents(table) {
  return table.filter(({ binary, found }) => existsSync(found) || (binary && findOnPath(binary)));
}

export const MCP_SERVER_URL = URL;
