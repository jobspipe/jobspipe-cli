# AGENTS.md: JobsPipe

Instructions for AI coding agents working with the JobsPipe API and this CLI.

JobsPipe is a developer API with two functions over one host and one key:

1. **Job search**: live, normalized job postings from 60+ sources across 160+ countries
   (Workday, Greenhouse, Lever, Ashby, LinkedIn, and more).
2. **Tech search (stack scan)**: detect the technologies a domain runs, with
   confidence scores.

## Install this skill

```bash
npx -y jobspipe-cli init
jobspipe login
```

Get a free key at https://jobspipe.dev/signup. A new account gets 1,000 credits
once. They do not refill.

[`SKILL.md`](./SKILL.md) is the agent skill: the commands, their prices and how to read an
answer. [`reference/api.md`](./reference/api.md) has the HTTP requests, filters, fields and
errors. Read it before writing code against the API.

## Commands

```bash
jobspipe jobs --title "software engineer" --country US --remote --limit 5 --agent
jobspipe count --by country --title "software engineer" --agent
jobspipe brief stripe.com --agent
jobspipe salary --title "software engineer" --country US --agent
jobspipe stack stripe.com --agent
jobspipe --help
```

With `--agent`, data commands print a short JSON answer: `summary`, `data`, `next` and
`metadata`. Pass `--full` for every field or `--json` for the API's own response. Authenticate
with `jobspipe login`, or set `JOBSPIPE_API_KEY`, which wins over a login.

## Conventions for agents

- Prefer the CLI for one-off lookups. Call the REST API directly
  (`https://api.jobspipe.dev`) when integrating into code.
- A raw filter object (positional arg, or `-` for stdin) overrides flags and exposes the
  full job-search surface. Use it when a flag does not exist.
- Respect quota and rate limits: `402` means the account is out of credits, `429` means
  slow down and retry. `SPENDING_PAUSED` means the user paused spending: stop and ask them.
- A live stack scan costs 5 credits and a recent one from cache 3.

## Resources

- API docs: https://jobspipe.dev/docs
- OpenAPI spec: https://jobspipe.dev/openapi.json
- Authentication & agent auth: https://jobspipe.dev/auth.md
- MCP server: https://mcp.jobspipe.dev/mcp (send your key as `Authorization: Bearer jp_live_...`)
- Machine-readable index: https://jobspipe.dev/llms.txt
