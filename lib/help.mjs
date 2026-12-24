import { FLAGS } from "./args.mjs";
import { DATA_COMMANDS, DATA_FLAGS } from "./commands.mjs";

export const GLOBAL_FLAGS = ["agent", "json", "timeout", "api-key", "base-url", "help", "version"];

function flagLine(name) {
  const { value, help } = FLAGS[name];
  return `  ${`--${name}${value ? ` ${value}` : ""}`.padEnd(26)} ${help}`;
}

const commandLines = (commands) =>
  Object.entries(commands).map(([name, { summary }]) => `  ${name.padEnd(12)} ${summary}`).join("\n");

const SEARCH_FLAGS = [...new Set(DATA_COMMANDS.jobs.flags)];

export function mainHelp(accountCommands, viewCommands) {
  return `jobspipe: search jobs, hiring companies and tech stacks with the JobsPipe API

Usage:
  jobspipe COMMAND [flags]
  jobspipe COMMAND --help

Data:
${commandLines(DATA_COMMANDS)}

Look closer:
${commandLines(viewCommands)}

Setup:
${commandLines(accountCommands)}

Auth:
  jobspipe login, or export JOBSPIPE_API_KEY=jp_live_... (free key: https://jobspipe.dev/signup)

Search flags for jobs, count and companies:
${SEARCH_FLAGS.map(flagLine).join("\n")}
  filters-json               raw filter object that overrides the flags above. Pass - to read it from stdin

Every data command:
${DATA_FLAGS.map(flagLine).join("\n")}

Global:
${GLOBAL_FLAGS.map(flagLine).join("\n")}

Exit codes:
  0 success, 1 failed, 2 wrong usage, 3 sign-in needed, 4 credits or rate limit, 5 partial result

Examples:
  jobspipe jobs --title "software engineer" --country US --remote --limit 5
  jobspipe jobs '{"description_or":["rust"],"posted_at_max_age_days":7,"limit":10}'
  jobspipe count --by country --title "data engineer" --max-age-days 30
  jobspipe salary --title "data engineer" --country US
  jobspipe stack stripe.com
`;
}

export function commandHelp(command, extraFlags) {
  const names = [...new Set([...command.flags, ...extraFlags, ...GLOBAL_FLAGS])];
  return `jobspipe ${command.usage}\n\n${command.details ?? command.summary}\n\nFlags:\n${names.map(flagLine).join("\n")}\n`;
}
