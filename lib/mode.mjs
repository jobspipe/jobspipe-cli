import { callingAgent } from "./client.mjs";

const PLAIN_FLAGS = ["json", "jsonl", "output"];
const here = () => ({ env: process.env, isTerminal: Boolean(process.stdout.isTTY) });

export function outputMode(flags, { env, isTerminal } = here()) {
  if (PLAIN_FLAGS.some((name) => flags[name])) return "json";
  if (flags.agent || callingAgent(env)) return "agent";
  return isTerminal ? "human" : "json";
}

export function failureMode(argv, place = here()) {
  if (argv.includes("--agent")) return "json";
  const names = argv.map((token) => (token === "-o" ? "output" : /^--([^=]+)/.exec(token)?.[1])).filter(Boolean);
  return outputMode(Object.fromEntries(names.map((name) => [name, true])), place) === "agent" ? "json" : "text";
}

export function colorAllowed(env = process.env) {
  return !env.NO_COLOR && env.TERM !== "dumb";
}
