# jobspipe-cli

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

An older JobsPipe skill added with `npx skills add` is updated, as long as you have not
edited it, and `setup undo` puts it back. Setup leaves alone anything else it did not write,
such as a skill of your own, a symlinked file or a config with comments, and says so. To
manage it later:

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
| `jobspipe brief stripe.com` | One company on one page: hiring trend, teams, new tech, US layoffs | 3, or 6 for some websites |
| `jobspipe salary --title "data engineer" --country US` | Advertised pay percentiles | 3 |
| `jobspipe layoffs --state CA` | US layoff notices | 1 each |
| `jobspipe stack stripe.com` | Technologies a domain runs | 5 |
| `jobspipe tech snowflake` | Companies whose postings name a technology | 3 each |
| `jobspipe plan "senior rust jobs in Berlin"` | Search filters for a sentence | Free |
| `jobspipe account` | Your plan and credits left | Free |
| `jobspipe feedback "wrong salary" --category data_quality` | Tell us what is wrong | Free |

`jobspipe COMMAND --help` lists the flags of one command.

### In your terminal

A search prints a table that fits your window, then what it cost and what to run next:

```
  #  Job                   Company  Location        Pay  Posted
  1  Data Engineer         Acme     Berlin                   2d
  2  Senior Data Engineer  Globex   Munich    $90K-110K      2d

  2 jobs, more available. 2 credits spent, 9,410 left
  Next  jobspipe jobs --more   jobspipe open 1
```

`jobspipe open 2` opens the second row in your browser. `jobspipe jobs --more` reads the next
page of the last jobs search you ran in that shell. In another shell it is refused for free and
prints the full command to run instead, so it never pays for the wrong search. That includes
runs through `npx`, which starts a new shell each time. A program that starts several runs itself
counts as one shell, so those runs share one place.

Only your last search can be continued. A newer one in that shell that was piped, used `--json` or
failed ends the place of the older one.

For these the CLI keeps the links and the search of the last result shown in a terminal, in
`~/.config/jobspipe/last-result.json`, readable only by you. Keys and email addresses in titles
are masked, and a search that holds a key is not saved. Agents never touch that file. They get the whole next command, with `--cursor`.

`jobspipe brief` takes a name, a website or a company key, and shows one company on one page:

```
  Acme  acme.com                                               hiring ▲ 24%
  Software, Berlin, DE                                  4 weeks vs 4 before

  Open roles      128 in 6 countries
  New each week   ▃▄▃▅▄▅▆▅▇▆██  12 weeks
  New in 30 days  dbt, Kafka
  US layoffs      no US notices found
```

In a large enough window its keys go further: `j` for the newest jobs, `t` for the tech stack,
`w` to watch the company and `o` for its site. `j` and `t` cost credits, so they name the price
and wait for Enter. Any other key cancels, and so does a window too small to show the price.

### Watch your agents spend

Run `jobspipe live` in a second window to watch the `jobspipe` calls your agents make on this
computer, with the credits they spend. Press `p` to pause spending: paid calls stop until you
resume or close the window. Calls made through the hosted MCP server do not show there. The
list is kept in a small private file next to the last result, without keys, email addresses
or results. A call whose answer was lost, or that you stopped with Ctrl-C, is listed with the most
it may have cost.

`jobspipe live --clear` deletes the list and the last result. With `JOBSPIPE_NO_HISTORY=1` the CLI
keeps neither, so `open` and `jobs --more` have nothing to work from.

### Mistakes and empty searches

In a terminal or for an agent, a misspelled field, level, dimension or date is refused before
anything is sent, with the closest right one. In a pipe it is sent as you typed it, with a
warning on stderr. When a search finds nothing, the answer names the filters most likely
to blame and one wider command to try.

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
`--max-credits` refuses a call that could cost more. When the API leaves out a price, the CLI says
"up to" the most it can be. If you stop a search between pages, you keep the rows you paid for and
get the command for the rest.

## Scripts and agents

In a terminal you get a table. In a pipe you get the API's whole answer as JSON. Inside a
coding agent the CLI prints a short JSON answer on its own: a one-line summary, one row a
line with the main fields, and what to run next. Errors go to stderr. The
[API reference](reference/api.md) lists the filters and fields.

| Option | What it does |
| --- | --- |
| `--agent` | The short answer for agents, where one is not detected |
| `--json` | The API's whole answer, as in a pipe |
| `--full` | Every field, in a terminal or for an agent |
| `--select id,job_title` | Keep these fields of each record |
| `--jsonl` | The whole answer, one record a line |
| `--max-chars N` | Shorten long text |
| `--max-results N` | Follow the cursor until N rows are read (`jobs`) |
| `-o FILE` | Write to a new file, in a folder that exists |
| `--timeout SECONDS` | Give up after this long, 120 by default |

| Exit code | Meaning |
| --- | --- |
| 0 | Success, including no matches |
| 1 | The call failed |
| 2 | Wrong flag, argument or filter |
| 3 | Sign-in needed or refused |
| 4 | Out of credits, rate limited, over `--max-credits` or paused in `jobspipe live` |
| 5 | Partial result. The rows on stdout are good, and the error says what they cost and how to read the rest |

## What the CLI sends

Requests name the CLI version, the operating system and, when it can tell, the coding
agent that ran it, such as `claude-code`. Set `DO_NOT_TRACK=1` to leave all of that out.

## Upgrading

From 0.3:

- Agents now get the short answer by default, and so does `--agent`. Pass `--full` for every
  field, or `--json` for the API's whole answer.
- A terminal now shows tables. Pass `--json` for the JSON it used to print.
- Piped output with no agent is unchanged, and so is what a script sends. A value or `--select`
  field that looks misspelled only adds a warning on stderr.
- In a terminal and for agents, such a value or field now stops with exit code 2 before anything
  is sent.
- A call whose answer is cut off now fails with `CONNECTION_LOST`, not `NETWORK_ERROR`, and is not
  marked `retryable`, because it may have been charged. The same goes for a 5xx that did not come
  from the API itself, such as a 520 or 524 of a proxy.

A few things also change in a pipe:

- With `--max-results`, a broken page halfway gives the rows so far and exit code 5. It used to
  lose them and exit 1. The message on stderr names the cost and the whole command for the rest.
- With `--max-results`, a price the API left out gives `credits_charged_up_to` in place of a
  `credits_charged` that was too low.
- `-o` into a folder that is missing or read-only stops with exit code 2 before anything is sent.
  If the file cannot be written after the call, the answer goes to stdout and the exit code is 1.
- Ctrl-C, SIGTERM and SIGHUP during a paid call exit with 130, 143 and 129, say what may have been
  charged and print the rows already read.
- A `--timeout` above 2147483 is refused. It used to give up at once.
- A piped `jobs` search says on stderr when it could not end the place of an older search.
- The skill is shorter and has a second file, `reference/api.md`. Run `jobspipe setup refresh`
  to update the agents you set up before.

From 0.1, mistakes that used to be ignored are errors: an unknown flag, a limit that is not a
number, or a search with no filter. A failed call used to exit 1 whatever the reason.

## Develop

When `SKILL.md` or `reference/api.md` changes, add its new SHA-256 to `lib/published.mjs`, so later
versions recognise it. A test checks this.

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
