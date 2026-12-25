import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { all } from "./args.mjs";
import { agentTable, detectAgents } from "./agents.mjs";
import { VERSION } from "./client.mjs";
import { editorFor } from "./edits.mjs";
import { CliError, EXIT, usage } from "./errors.mjs";
import { atomicWrite, configDir, findOnPath, inspect, removeEmptyDir, removeFile, tilde } from "./files.mjs";
import { confirm } from "./picker.mjs";
import { canDrawScreen, openScreen } from "./screen.mjs";

const PACKAGE = `jobspipe-cli@${VERSION}`;
const statePath = () => join(configDir(), "managed.json");
const keyOf = ({ kind, path }) => `${kind}|${path}`;
const withReference = (skill) => [skill, { kind: "reference", path: join(dirname(skill.path), "reference", "api.md"), skill: keyOf(skill), client: skill.client }];

function readState() {
  let text;
  try {
    text = readFileSync(statePath(), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError(EXIT.runtime, "BAD_STATE", `${tilde(statePath())} is damaged. Move it away and run setup again`);
  }
}

function selectAgents(table, flags) {
  const names = all(flags, "client").flatMap((list) => list.split(",")).map((name) => name.trim()).filter(Boolean);
  if (names.length && flags.all) throw usage("choose --client or --all");
  const unknown = names.find((name) => !table.some((agent) => agent.name === name));
  if (unknown) throw usage(`unknown client "${unknown}". Choose from ${table.map((agent) => agent.name).join(", ")}`);
  return names.length ? table.filter((agent) => names.includes(agent.name)) : detectAgents(table);
}

function itemsFor(agent, { mcp, rules }) {
  const items = withReference({ kind: "skill", path: agent.skill });
  if (mcp && agent.mcp) items.push({ kind: "mcp", ...agent.mcp });
  if (rules && agent.rule) items.push({ kind: "rule", path: agent.rule });
  return items.map((item) => ({ ...item, client: agent.name }));
}

function planAdd(items, state) {
  const next = { ...state };
  const changes = [];
  const notes = [];
  const refused = new Set();
  for (const item of items) {
    if (refused.has(item.skill)) continue;
    const key = keyOf(item);
    const owned = next[key];
    const file = inspect(item.path);
    const result = file.problem ? { reason: file.problem } : editorFor(item).add(file.text, file.text === null ? undefined : owned, item);
    if (result.reason) {
      refused.add(key);
      notes.push(`Left ${tilde(item.path)} alone: ${result.reason}`);
      continue;
    }
    const isSame = result.after === file.text;
    const clients = next[item.skill]?.clients ?? [...new Set([...(owned?.clients ?? []), item.client])];
    next[key] = {
      kind: item.kind, path: item.path, format: item.format, ...result.record, clients,
      created: file.text === null || (owned?.created ?? false),
    };
    if (!isSame && !changes.some((change) => change.path === item.path)) {
      changes.push({ kind: item.kind, path: item.path, clients, before: file.text, after: result.after, mode: file.mode, note: result.isOlder ? "replaces an older JobsPipe version" : undefined });
    }
  }
  return { state: next, changes, notes };
}

function planRemove(state, clients) {
  const next = { ...state };
  const changes = [];
  const notes = [];
  for (const [key, record] of Object.entries(state)) {
    const remaining = clients.length ? record.clients.filter((name) => !clients.includes(name)) : [];
    if (remaining.length) {
      next[key] = { ...record, clients: remaining };
      continue;
    }
    const file = inspect(record.path);
    if (file.text === null) {
      delete next[key];
      continue;
    }
    const result = file.problem ? { reason: file.problem } : editorFor(record).remove(file.text, record);
    if (result.reason) {
      notes.push(`Left ${tilde(record.path)} alone: ${result.reason}`);
      continue;
    }
    delete next[key];
    const isEmpty = result.empty || !result.after?.trim();
    const after = record.created && isEmpty ? null : result.after;
    changes.push({ kind: record.kind, path: record.path, clients: record.clients, before: file.text, after, mode: file.mode, note: record.replaced ? "puts the older version back" : undefined });
  }
  return { state: next, changes, notes };
}

function writeOrRemove(path, text, mode, kind) {
  if (text !== null) return atomicWrite(path, text, mode);
  removeFile(path);
  if (["skill", "reference"].includes(kind)) removeEmptyDir(dirname(path));
  if (kind === "reference") removeEmptyDir(dirname(dirname(path)));
}

function apply({ changes, state }) {
  const done = [];
  try {
    for (const change of changes) {
      const now = inspect(change.path);
      if (now.problem || (now.text !== change.before && now.text !== change.after)) {
        throw new Error(`${tilde(change.path)} changed while setup was running`);
      }
      writeOrRemove(change.path, change.after, change.mode, change.kind);
      done.push(change);
    }
    atomicWrite(statePath(), `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    for (const change of done.reverse()) writeOrRemove(change.path, change.before, change.mode, change.kind);
    throw new CliError(EXIT.runtime, "SETUP_FAILED", `${error.message}. Nothing was changed, so fix this and run setup again`);
  }
}

function report(flags, details, text) {
  process.stdout.write(flags.json || flags.agent ? `${JSON.stringify(details)}\n` : `${text}\n`);
}

const LABELS = { skill: "skill", reference: "reference", mcp: "MCP server", rule: "instructions" };

function describe(changes, verb) {
  return changes.map(({ kind, clients, path, note }) => `${verb} ${LABELS[kind]} for ${clients.join(", ")}  ${tilde(path)}${note ? `  (${note})` : ""}`);
}

function isInteractive(flags) {
  return Boolean(process.stdin.isTTY && process.stderr.isTTY && !flags.agent && !flags.json);
}

async function approve(flags, plan) {
  if (flags.yes) return true;
  if (!isInteractive(flags)) throw usage("this is not an interactive terminal, so nothing was changed. Run it in a terminal window to choose, or review with --dry-run and apply with --yes");
  process.stderr.write(`${plan.join("\n")}\n`);
  return confirm("Apply these changes?");
}

function needsCommand() {
  const found = findOnPath("jobspipe");
  if (!found) return true;
  const { stdout } = spawnSync(found, ["--version"], { encoding: "utf8", timeout: 5000, shell: process.platform === "win32" });
  return stdout?.trim() !== VERSION;
}

function installCommand() {
  return new Promise((resolve) => {
    const child = spawn("npm", ["install", "-g", PACKAGE], { stdio: "ignore", shell: process.platform === "win32" });
    child.on("error", () => resolve(false));
    child.on("close", (status) => resolve(status === 0));
  });
}

const NPM_FAILED = `npm could not install the jobspipe command. Use npx -y jobspipe-cli instead, or run npm install -g ${PACKAGE} yourself`;

function screenRows(agents, options, canInstall) {
  const rows = agents.map((agent) => {
    const hasMcp = options.mcp && agent.mcp;
    return {
      id: agent.name,
      label: agent.label,
      note: hasMcp ? "skill + MCP" : "skill",
      next: hasMcp ? agent.signIn ?? "sign in when it asks" : "skill installed",
      on: true,
      files: itemsFor(agent, { ...options, rules: false }).map(({ path }) => tilde(path)),
    };
  });
  const ruleFiles = [...new Set(agents.map((agent) => agent.rule).filter(Boolean))].map(tilde);
  if (ruleFiles.length) rows.push({ id: "rules", label: "Prefer JobsPipe", note: "for hiring questions", on: false, files: ruleFiles });
  if (canInstall) rows.push({ id: "install", label: "jobspipe command", note: "npm install -g", on: true, files: [`npm install -g ${PACKAGE}`] });
  return rows;
}

function interrupted() {
  return new CliError(EXIT.interrupted, "INTERRUPTED", "stopped. Your agents were not changed");
}

async function installOnScreen(agents, options, canInstall, canSignIn) {
  let interrupt;
  const stopped = new Promise((_resolve, reject) => (interrupt = () => reject(interrupted())));
  stopped.catch(() => {});
  const screen = openScreen(screenRows(agents, options, canInstall), { version: VERSION, onInterrupt: interrupt });
  let result;
  let notes = [];
  let farewell = "";
  try {
    const { outcome, rows } = await screen.pick();
    if (outcome === "cancel") {
      farewell = "Cancelled. Nothing was changed.\n";
      return { applied: false };
    }
    const isOn = (id) => rows.some((row) => row.id === id && row.on);
    screen.work();
    const didInstall = !isOn("install") || (await Promise.race([installCommand(), stopped]));
    const chosen = agents.filter(({ name }) => isOn(name));
    const plan = planAdd(chosen.flatMap((agent) => itemsFor(agent, { ...options, rules: isOn("rules") })), readState());
    apply(plan);
    notes = [...(didInstall ? [] : [NPM_FAILED]), ...plan.notes];
    const finalRows = didInstall ? rows : rows.map((row) => (row.id === "install" ? { ...row, on: false } : row));
    result = await screen.done({ rows: finalRows, notes, canSignIn });
  } finally {
    if (!screen.hidesNotes()) notes = [];
    screen.close();
    process.stderr.write(farewell);
  }
  if (notes.length) process.stderr.write(`\n${notes.join("\n")}\n`);
  return { applied: true, wantsSignIn: result.outcome === "sign-in" };
}

function nextSteps(agents, options) {
  if (!options.mcp) return [];
  const steps = agents.filter((agent) => agent.mcp).map(({ label, signIn }) => `  ${label}: ${signIn ?? "sign in when it asks"}`);
  return steps.length ? ["", "Restart your agents, then sign in to JobsPipe once in each:", ...steps] : [];
}

async function install(flags, { isInit = false, canSignIn = false } = {}) {
  const table = agentTable();
  const agents = selectAgents(table, flags);
  const options = { mcp: !flags["no-mcp"], rules: Boolean(flags.rules) };
  const shouldInstall = isInit && !flags["skip-install"] && needsCommand();
  const hasFlags = ["yes", "dry-run", "client", "all", "rules"].some((name) => flags[name]);
  const canUseScreen = isInit && !hasFlags && isInteractive(flags) && canDrawScreen(process.env, process.stderr.columns, process.stderr.rows);
  if (canUseScreen && (agents.length || shouldInstall)) return installOnScreen(agents, options, shouldInstall, canSignIn);
  const plan = planAdd(agents.flatMap((agent) => itemsFor(agent, options)), readState());
  const lines = [...describe(plan.changes, "Install"), ...plan.notes];
  if (shouldInstall) lines.unshift(`Install the jobspipe command  npm install -g ${PACKAGE}`);
  if (!agents.length) lines.push(`No supported agent was found. Name one with --client: ${table.map(({ name }) => name).join(", ")}`);
  if (flags["dry-run"]) {
    report(flags, { dry_run: true, plan: lines }, lines.join("\n") || "Already up to date.");
    return { applied: false };
  }
  const hasWork = plan.changes.length > 0 || shouldInstall;
  if (hasWork && !(await approve(flags, lines))) {
    report(flags, { applied: false }, "Cancelled. Nothing was changed.");
    return { applied: false };
  }
  const outcome = [];
  if (shouldInstall) {
    process.stderr.write("Installing the jobspipe command with npm...\n");
    outcome.push((await installCommand()) ? "Installed the jobspipe command" : NPM_FAILED);
  }
  apply(plan);
  outcome.push(...describe(plan.changes, "Installed"), ...plan.notes);
  if (!hasWork) outcome.push(agents.length ? "Already up to date." : lines.at(-1));
  else if (!agents.length) outcome.push(lines.at(-1));
  if (plan.changes.length) outcome.push(...nextSteps(agents, options), "", "Remove everything with jobspipe setup undo.");
  report(flags, { applied: true, changed: plan.changes.length, notes: plan.notes, agents: agents.map(({ name }) => name) }, outcome.join("\n"));
  return { applied: true };
}

async function refresh(flags) {
  const state = readState();
  const table = agentTable();
  const chosen = selectClients(flags, table);
  const isDeleted = (item) => Boolean(state[keyOf(item)]) && inspect(item.path).text === null;
  const items = Object.values(state)
    .filter(({ kind, clients }) => ["skill", "rule"].includes(kind) && (!chosen.length || clients.some((name) => chosen.includes(name))))
    .filter((record) => !isDeleted(record))
    .map((record) => ({ ...record, client: record.clients[0] }))
    .flatMap((item) => (item.kind === "skill" ? withReference(item) : item))
    .filter((item) => !isDeleted(item));
  await finish(flags, planAdd(items, state), "Update", "Already up to date.");
}

function selectClients(flags, table) {
  return flags.client ? selectAgents(table, flags).map(({ name }) => name) : [];
}

async function finish(flags, plan, verb, nothing) {
  const lines = [...describe(plan.changes, verb), ...plan.notes];
  if (flags["dry-run"]) return report(flags, { dry_run: true, plan: lines }, lines.join("\n") || nothing);
  if (plan.changes.length && !(await approve(flags, lines))) return report(flags, { applied: false }, "Cancelled. Nothing was changed.");
  apply(plan);
  report(flags, { applied: true, changed: plan.changes.length, notes: plan.notes }, lines.join("\n") || nothing);
}

export function setupItems() {
  return Object.values(readState())
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((record) => {
      const file = inspect(record.path);
      const isIntact = !file.problem && file.text !== null && !editorFor(record).remove(file.text, record).reason;
      return { clients: record.clients, kind: record.kind, path: record.path, state: file.text === null ? "missing" : isIntact ? "installed" : "changed" };
    });
}

const ACTIONS = {
  status(flags) {
    const items = setupItems();
    const lines = items.map(({ clients, kind, path, state }) => `${state.padEnd(10)} ${LABELS[kind].padEnd(13)} ${clients.join(", ")}  ${tilde(path)}`);
    report(flags, { items }, lines.join("\n") || "Nothing is set up. Run jobspipe setup.");
  },
  refresh,
  undo: (flags) => finish(flags, planRemove(readState(), selectClients(flags, agentTable())), "Remove", "Nothing to remove."),
};

export async function runSetup(flags, positionals) {
  const [action, extra] = positionals;
  if (action === undefined) return install(flags);
  if (extra !== undefined || !Object.hasOwn(ACTIONS, action)) throw usage(`unexpected argument "${extra ?? action}". Use setup, setup status, setup refresh or setup undo`);
  return ACTIONS[action](flags);
}

export async function runInit(flags, positionals, { canSignIn }) {
  if (positionals.length) throw usage(`unexpected argument "${positionals[0]}"`);
  return install(flags, { isInit: true, canSignIn });
}
