#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closest, parseArgs } from "../lib/args.mjs";
import { credential, credentialSource, runLogin, runLogout } from "../lib/auth.mjs";
import { briefCommand } from "../lib/brief.mjs";
import { VERSION, callingAgent } from "../lib/client.mjs";
import { DATA_COMMANDS, DATA_FLAGS, runData } from "../lib/commands.mjs";
import { runDoctor } from "../lib/doctor.mjs";
import { runEnv } from "../lib/envfile.mjs";
import { CliError, EXIT, formatError, hintForStatus, usage } from "../lib/errors.mjs";
import { buildFilters } from "../lib/filters.mjs";
import { GLOBAL_FLAGS, commandHelp, mainHelp } from "../lib/help.mjs";
import { liveCommand } from "../lib/live.mjs";
import { failureMode, outputMode } from "../lib/mode.mjs";
import { checkOutput } from "../lib/output.mjs";
import { openCommand } from "../lib/open.mjs";
import { confirm } from "../lib/picker.mjs";
import { endPlace } from "../lib/session.mjs";
import { runInit, runSetup } from "../lib/setup.mjs";
import { cleanText } from "../lib/table.mjs";
import { checkValues, likelyTypo } from "../lib/values.mjs";

function withoutArguments(run) {
  return (flags, positionals) => {
    if (positionals.length) throw usage(`unexpected argument "${positionals[0]}"`);
    return run(flags);
  };
}

async function initThenSignIn(flags, positionals) {
  const canSignIn = !flags.yes && !credentialSource(flags) && Boolean(process.stdin.isTTY);
  const { applied, wantsSignIn } = await runInit(flags, positionals, { canSignIn });
  if (!applied || !canSignIn) return;
  const shouldSignIn = wantsSignIn ?? (await confirm("Sign in to JobsPipe now, for the jobspipe command?"));
  if (shouldSignIn) await runLogin(flags);
}

const SETUP_FLAGS = ["client", "all", "rules", "no-mcp", "yes", "dry-run"];
const ACCOUNT_COMMANDS = {
  init: {
    usage: "init [flags]",
    summary: "install the command and connect your coding agents",
    flags: [...SETUP_FLAGS, "skip-install"],
    run: initThenSignIn,
  },
  setup: {
    usage: "setup [status | refresh | undo] [flags]",
    summary: "connect agents, or inspect, update and remove what was set up",
    flags: SETUP_FLAGS,
    run: runSetup,
  },
  login: {
    usage: "login [flags]",
    summary: "sign in with your browser",
    flags: ["no-open"],
    run: withoutArguments(runLogin),
  },
  logout: {
    usage: "logout",
    summary: "forget the saved sign-in",
    flags: [],
    run: withoutArguments(runLogout),
  },
  doctor: {
    usage: "doctor",
    summary: "check the command, the sign-in and your agents",
    flags: [],
    run: withoutArguments(runDoctor),
  },
  env: {
    usage: "env [-] [flags]",
    summary: "save an API key to your app's .env, kept out of git",
    flags: ["file", "overwrite"],
    run: runEnv,
  },
};
const VIEW_COMMANDS = {
  brief: { ...briefCommand, run: (flags, positionals) => briefCommand.run(flags, positionals, { mode: outputMode(flags) }) },
  open: openCommand,
  live: liveCommand,
};
const COMMANDS = { ...DATA_COMMANDS, ...VIEW_COMMANDS, ...ACCOUNT_COMMANDS };
const HELP = mainHelp(ACCOUNT_COMMANDS, VIEW_COMMANDS);

export { HELP, buildFilters, hintForStatus, parseArgs };

function checkFlags(name, allowed, flags) {
  const stray = Object.keys(flags).find((flag) => !allowed.includes(flag));
  if (stray) throw usage(`--${stray} is not a flag of ${name}. See jobspipe ${name} --help`);
}

function warnOfTypo(name, flags) {
  const typo = flags.agent ? undefined : likelyTypo(name, flags);
  if (typo) process.stderr.write(`jobspipe: warning: ${cleanText(typo)}\n`);
  return flags;
}

function startsPersonsSearch(name, flags) {
  return name === "jobs" && !flags.more && !flags["dry-run"] && !flags.agent && !callingAgent();
}

async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.version) return void process.stdout.write(`${VERSION}\n`);
  const name = positionals.shift();
  if (!name || name === "help") return void process.stdout.write(HELP);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    const guess = closest(name, Object.keys(COMMANDS));
    throw usage(`unknown command "${name}".${guess ? ` Did you mean ${guess}?` : ""} See jobspipe --help`);
  }
  const isData = name in DATA_COMMANDS;
  const extra = isData ? DATA_FLAGS : [];
  if (flags.help) return void process.stdout.write(commandHelp(command, extra));
  if (startsPersonsSearch(name, flags)) endPlace();
  checkFlags(name, [...command.flags, ...extra, ...GLOBAL_FLAGS], flags);
  if (!isData) return command.run(flags, positionals);
  const checked = outputMode(flags) === "json" ? warnOfTypo(name, flags) : checkValues(name, flags);
  checkOutput(checked);
  return runData(name, checked, positionals, () => credential(checked));
}

function endQuietly(error) {
  if (error.code !== "EPIPE") throw error;
  process.exit();
}

function isInvokedAsBin() {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isInvokedAsBin()) {
  const argv = process.argv.slice(2);
  for (const stream of [process.stdout, process.stderr]) stream.on("error", endQuietly);
  process.on("SIGINT", () => process.exit(EXIT.interrupted));
  main(argv).catch((error) => {
    const known = error instanceof CliError ? error : new CliError(EXIT.runtime, "INTERNAL_ERROR", error.message);
    process.stderr.write(formatError(known, failureMode(argv) === "json"));
    process.exitCode = known.exit;
  });
}
