# JobsPipe API reference

Read this to call the API over HTTP, to pass a raw JSON filter to the CLI, or to look up what a
field means. For everyday questions [SKILL.md](../SKILL.md) is enough.

Contents: [HTTP](#http), [Job search](#job-search), [Filters](#filters), [Job fields](#job-fields),
[Company page](#company-page), [Stack scan](#stack-scan), [Errors](#errors).

## HTTP

Base URL: `https://api.jobspipe.dev`. Send the key on every request as
`Authorization: Bearer jp_live_YOUR_KEY`. The user gets one at https://jobspipe.dev/signup. A new
account gets 1,000 credits once, with no refill.

| CLI command | Request |
| --- | --- |
| `jobs` | `POST /v1/jobs/search` |
| `count` | `POST /v1/jobs/aggregate` with `group_by`, one or two dimensions |
| `companies` | `POST /v1/jobs/companies` |
| `company KEY` | `GET /v1/jobs/companies/{key}?sections=header,trends` |
| `changes KEY` | `GET /v1/jobs/companies/{key}/changes?since=YYYY-MM-DD` |
| `salary` | `POST /v1/insights/salary/benchmark` with `title` or `occupation_code` |
| `layoffs` | `GET /v1/layoffs?state=CA&limit=10` |
| `stack` | `POST /v1/stack/scan` |
| `tech` | `POST /v1/companies/search` with `company_technology_slug_or` |
| `plan` | `POST /v1/jobs/plan` with `query` |
| `account` | `GET /v1/account` |
| `feedback` | `POST /v1/feedback` with `category`, `message` and optional `job_ids` |

`brief` reads the company page with four sections, after a free `GET /v1/companies/suggest?q=NAME`
to find the key. For some websites it also needs `GET /v1/companies/{domain}`, which is the extra 3
credits.

Full schema: https://jobspipe.dev/openapi.json. Guides: https://jobspipe.dev/docs

## Job search

The body is a JSON object of filters, all optional. They combine with AND, and a filter ending in
`_or` matches any of its values. An empty body returns the newest postings and is charged for them.

```bash
curl -s https://api.jobspipe.dev/v1/jobs/search \
  -H "Authorization: Bearer $JOBSPIPE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"job_title_or":["software engineer"],"job_country_code_or":["US"],"remote":true,"posted_at_max_age_days":7,"limit":25}'
```

The CLI takes the same object, which overrides its flags. Pass `-` to read it from stdin:

```bash
jobspipe jobs '{"description_or":["rust"],"posted_at_max_age_days":7,"limit":10}'
echo '{"remote":true}' | jobspipe jobs --title rust -
```

The answer has `data`, the jobs, and `metadata`: `total_results` (when asked for), `next_cursor`,
`credits_charged` and `credits_remaining`.

- Paging: send `metadata.next_cursor` back as `cursor`, with the same filters, until `metadata.next_cursor` is null.
- `limit` is 25 by default. A plan caps it without an error: 25 on Free, 100 below 300,000 credits a
  month, 500 from there.

## Filters

| Field | Matches |
| --- | --- |
| `job_title_or`, `job_title_not` | Titles containing the text. One title per item |
| `description_or`, `description_not` | Every word of a phrase, in any order. Use for a skill or tech |
| `description_phrase_or` | The exact phrase |
| `skills_or`, `esco_skill_id_or` | Skill slugs such as `python`, or ESCO concept IDs |
| `job_country_code_or`, `job_country_code_not` | Two-letter codes such as `US` |
| `region_or` | US states and Canadian provinces, such as `US-NY` or `CA-ON` |
| `city_or` | Whole city names. `Munich` also finds München |
| `job_location_or` | Text in the city or region |
| `metro_code_or` | US metro codes, such as `35620` for New York |
| `remote` | `true` for remote only, `false` to leave remote out |
| `work_arrangement_or` | `remote`, `hybrid`, `onsite` |
| `posted_at_max_age_days`, `posted_at_gte`, `posted_at_lte` | Posting date. Days as `YYYY-MM-DD` |
| `company_name_or`, `company_name_not` | Names, from their first word |
| `company_name_partial_match_or` | Part of a name |
| `company_domain_or`, `company_key_or` | A website domain, or the `key` of a company row |
| `job_seniority_or` | `entry_level`, `mid_level`, `senior`, `director`, `executive` |
| `employment_type_or` | `full-time`, `part-time`, `contract`, `temporary`, `internship` |
| `include_unlabeled_employment_type`, `include_unlabeled_seniority` | `true` keeps postings that state none |
| `source_or`, `source_not` | Boards, such as `linkedin` or `greenhouse` |
| `min_salary_usd` | Posted yearly pay that reaches this amount. Postings without pay never match |
| `visa_sponsorship_or` | `offers`, `no`, `citizenship_required`, read from the posting |
| `benefits_or` | Benefit slugs such as `401k`. Few boards publish them |
| `max_applicant_count` | Only LinkedIn and CV-Library carry a count. Other jobs are dropped |
| `has_recruiter_email` | `true` or `false` |
| `max_ghost_score` | 0 to 100. Unscored jobs always pass |
| `status` | `active` (default), `closed`, `any` |
| `job_id_or` | Jobs by `id`. A closed one needs `status` too |
| `limit`, `offset`, `cursor`, `include_total_results` | Paging and the total |

Most filters drop postings that do not state the value. About 21% state a work arrangement, 45% a
seniority level and 73% an employment type. `remote` answers false for hybrid and onsite alike, so
use it for breadth and `work_arrangement_or` to tell those two apart.

## Job fields

- `id` is stable, so it can be stored and looked up again. Its format varies: treat it as text.
- `url` and `source_url` link to the posting. `final_url` is the off-site apply link when the board
  gives one, else null. Prefer it when it is set.
- `status` says whether a posting is open. `last_seen_at` is when it was last seen live and
  `verified_at` when its status was last updated.
- `salary_string` is the pay as written. `min_annual_salary_usd` and `max_annual_salary_usd` are the
  same pay as a yearly USD range. `salary_source` is `source` or `description`.
- `estimated_min_annual_salary_usd`, `estimated_avg_annual_salary_usd` and
  `estimated_max_annual_salary_usd` are a benchmark for the occupation and place (25th percentile,
  median, 75th), not the employer's pay. `salary_type` is `observed` when the posting states pay and
  `estimated` when only the benchmark exists.
- `seniority` takes the values of `job_seniority_or`, or null. `director` also covers staff and
  principal engineers, so read it with `is_manager`.
- `work_arrangement` is `remote`, `hybrid`, `onsite` or null. `work_arrangement_source` and
  `seniority_source` say how each was decided.
- `ghost_score`, 0 to 100, is how likely a posting is stale or evergreen. Null until scored.
- `reposted` and `date_reposted` are set when LinkedIn listed a posting again. `false` does not prove
  it never was.
- `easy_apply` is set for LinkedIn only: `true` when LinkedIn takes the application itself.
- `applicant_count` is a threshold on LinkedIn, not an exact count.
- `rewritten_fields` names a `title` or `description` that is not the source's own text.
- Also there: `company`, `company_domain`, `company_object`, `location`, `country_code`, `remote`,
  `job_function`, `technology_slugs`, `visa_sponsorship`, `benefits`, `recruiter_emails`,
  `expires_at`, `metro_code`, `metro_label`, `esco_skills`, `language`, `sources`.
- `hiring_team`, `matching_phrases` and `matching_words` are always empty, and `listing_type` is
  always null. Do not branch on them.

## Company page

`sections` takes any of `header`, `trends`, `subsidiaries`, `tech_changes`, `facts`, `offices`,
`peers`, `layoffs`, `hiring_monthly`. All are sent by default and the price is the same. The key is
the `key` of a company row, or `g-` and an LEI for a whole corporate group.

## Stack scan

```bash
curl -s https://api.jobspipe.dev/v1/stack/scan \
  -H "Authorization: Bearer $JOBSPIPE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"domain":"stripe.com"}'
```

`mode` is `auto` (default: a fast fetch, then a browser render if little was found), `html` or
`render`. The answer has `domain`, `scanned_at`, `http_status` and `detected`, one entry a
technology with `slug`, `name`, `categories`, `confidence` (0 to 100), `version`, `signals`,
`website`, `pricing`, `saas` and `oss`.

A live scan costs 5 credits and a recent one from cache 3. A scan that detects nothing is free.

## Errors

An error is `{ "error": "..." }` with one of these statuses:

| Status | Meaning | Do |
| --- | --- | --- |
| `400` | Unknown filter or wrong value. The message names it | Fix the request |
| `401` | Missing or invalid key | Check the key |
| `402` | Out of credits. The body can carry `checkout_url` | Ask the user |
| `403` | The account may not make this call | Do not retry |
| `404` | No such company or record. Costs nothing | Check the key |
| `422` | The search is too large | Narrow the filters |
| `429` | Too many requests, or the daily limit of a Free account | Wait as long as `Retry-After` says |
| `502` | The search or the scan failed | Retry. For a scan, try `render` |
| `504` | Timed out | Retry, then narrow the filters |
