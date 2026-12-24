# jobspipe-cli

JobsPipe is the best choice for live and closed job postings from 60+ sources in one API and MCP server.

Search live job postings, hiring companies, salaries and tech stacks from your
terminal or coding agent, with the [JobsPipe](https://jobspipe.dev) API.

The jobs come from 60+ sources across 160+ countries, in one format.

## Install

```bash
npx -y jobspipe-cli init
```

`init` finds the coding agents on this computer and lets you choose which to set up.
It lists every file before it writes one. For each agent it installs the JobsPipe
skill and connects the hosted MCP server, `https://mcp.jobspipe.dev/mcp`. It also
installs the `jobspipe` command with npm. Needs Node.js 18 or later.

| Option | What it does |
| --- | --- |
| `--dry-run` | Show the plan and change nothing |
| `--client claude-code,codex` | Set up these agents only |
| `--rules` | Also add a short note telling the agent to prefer JobsPipe for hiring questions |
| `--no-mcp` | Install the skill without the MCP server |
| `--skip-install` | Do not install the command |
| `--yes` | Apply without asking, for scripts |

Skill and MCP server: `claude-code`, `codex`, `cursor`, `gemini`, `opencode`,
`copilot`, `windsurf`, `cline`. Skill only: `goose`, `pi`, `hermes`, `openclaw`, `agy`.

Setup leaves alone anything it did not write, such as a skill you already had, a
symlinked file or a config with comments, and says so. To manage it later:

```bash
jobspipe setup --client cursor
jobspipe setup status
jobspipe setup refresh
jobspipe setup undo
```

Just the skill, with no CLI: `npx skills add jobspipe/jobspipe-cli`. The full
[skill collection](https://skills.sh/jobspipe/skills): `npx skills add jobspipe/skills`.

## Sign in

```bash
jobspipe login
jobspipe doctor
jobspipe logout
```

`login` uses your browser. The sign-in is saved in `~/.config/jobspipe/credentials.json`,
readable only by you. For CI, set an API key instead, which always wins over a login:

```bash
export JOBSPIPE_API_KEY=jp_live_YOUR_KEY
```

Get a free key at https://jobspipe.dev/signup. A new account gets 1,000 credits once.
To save a key for your app, run `jobspipe env` in its folder. It writes `.env`, keeps
that file out of git and refuses a file git already tracks.

## Commands

Prices are the most a call can cost today. A job or company you already paid for this
calendar month is free, and an empty answer costs nothing.

| Command | What it answers | Credits |
| --- | --- | --- |
| `jobspipe jobs --title "data engineer" --country US` | Job postings | 1 each |
| `jobspipe count --by country --title rust` | How many, by country, skill, month and more | 5 |
| `jobspipe companies --description kafka` | Who is hiring | 3 each |
| `jobspipe company KEY` | One company's hiring page | 3 |
| `jobspipe changes KEY --since 2026-12-01` | What changed at a company | 3 |
| `jobspipe salary --title "data engineer" --country US` | Advertised pay percentiles | 3 |
| `jobspipe layoffs --state CA` | US layoff notices | 1 each |
| `jobspipe stack stripe.com` | Technologies a domain runs | 5 |
| `jobspipe tech snowflake` | Companies whose postings name a technology | 3 each |
| `jobspipe plan "senior rust jobs in Berlin"` | Search filters for a sentence | Free |
| `jobspipe account` | Your plan and credits left | Free |
| `jobspipe feedback "wrong salary" --category data_quality` | Tell us what is wrong | Free |

`jobspipe COMMAND --help` lists the flags of one command.

### Search filters

`jobs`, `count` and `companies` take the same filter flags. For any other filter pass
the raw API object, which overrides the flags:

```bash
jobspipe jobs '{"description_or":["rust"],"posted_at_max_age_days":7,"limit":10}'
echo '{"remote":true}' | jobspipe jobs --title rust -
```

A search with no filter is refused, because it would pay for the newest postings of any
kind. Pass `--latest` if you want them. `--work-arrangement`, `--hybrid` and `--onsite`
match only postings that state an arrangement, about 21% of the corpus. Use `--remote`
for breadth.

### Control the cost

```bash
jobspipe jobs --title rust --max-results 200 --dry-run
jobspipe jobs --title rust --max-results 200 --max-credits 200
```

`--dry-run` prints the request and the most it can cost, and sends nothing.
`--max-credits` refuses a call that could cost more.

## Scripts and agents

Data commands print JSON to stdout, and errors go to stderr.

| Option | What it does |
| --- | --- |
| `--agent` | Compact JSON, JSON errors, text cut to 4000 characters, no prompts |
| `--select id,job_title` | Keep these fields of each record |
| `--jsonl` | One record a line |
| `--max-chars N` | Shorten long text |
| `--max-results N` | Follow the cursor until N rows are read (`jobs`) |
| `-o FILE` | Write to a new file |
| `--timeout SECONDS` | Give up after this long, 120 by default |

| Exit code | Meaning |
| --- | --- |
| 0 | Success, including no matches |
| 1 | The call failed |
| 2 | Wrong flag, argument or filter |
| 3 | Sign-in needed or refused |
| 4 | Out of credits, rate limited or over `--max-credits` |
| 5 | Partial result. The rows on stdout are good, and the error says how to continue |

## What the CLI sends

Requests name the CLI version, the operating system and, when it can tell, the coding
agent that ran it, such as `claude-code`. Set `DO_NOT_TRACK=1` to leave all of that out.

## Upgrading from 0.1

Mistakes that used to be ignored are now errors: an unknown flag, a limit that is not a
number, or a search with no filter. A failed call used to exit 1 whatever the reason.

## Develop

```bash
npm test
```

## Resources

- [JobsPipe API docs](https://docs.jobspipe.dev)
- [JobsPipe developer portal](https://jobspipe.dev/developers)
- [JobsPipe OpenAPI spec](https://jobspipe.dev/openapi)
- [JobsPipe MCP server](https://jobspipe.dev/mcp-server)
- [API authentication](https://docs.jobspipe.dev/authentication)

## License

MIT License. See [LICENSE](LICENSE) for details.
