import { all, closest, last } from "./args.mjs";
import { usage } from "./errors.mjs";

const words = (text) => text.trim().split(/\s+/);
const letters = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const JOB_FIELDS = words(`
  id job_title normalized_title company company_domain company_object employer_type location short_location long_location country_code country
  countries country_codes continents latitude longitude coordinates_source postal_code state_code cities remote hybrid seniority
  employment_statuses date_posted discovered_at status closed_at closed_reason has_blurred_data url source_url final_url salary_string
  salary_currency min_annual_salary max_annual_salary min_annual_salary_usd max_annual_salary_usd avg_annual_salary_usd keyword_slugs
  technology_slugs technologies occupation_code occupation_label occupation_confidence occupation_alternatives isic_division
  isic_division_label description easy_apply hiring_team reposted date_reposted matching_phrases matching_words work_arrangement is_manager
  job_function experience_years_min experience_years_max experience_text last_seen_at verified_at sources work_arrangement_source
  visa_sponsorship benefits salary_source salary_type estimated_min_annual_salary_usd estimated_avg_annual_salary_usd
  estimated_max_annual_salary_usd expires_at applicant_count recruiter_emails rewritten_fields listing_type metro_code metro_label
  normalized_city seniority_source esco_skills ghost_score language`);

const SECTIONS = words("header trends subsidiaries tech_changes facts offices peers layoffs hiring_monthly");

const FIELDS = {
  jobs: JOB_FIELDS,
  count: words("key jobs companies"),
  companies: words(`key name legal_name lei domain website logo linkedin_url employee_count revenue_usd industry hq_country hq_city employer_type
    jobs jobs_in_subtree last_posted countries depth parent_lei has_children children`),
  company: ["key", "found", ...SECTIONS, "metadata"],
  changes: words("company since until roles_opened roles_closed technologies_first_seen layoffs hiring_trend summary metadata"),
  salary: words("occupation_code occupation_label window_days country city count currency percentiles confidence suppressed"),
  layoffs: words("id state employer address city county zip notice_date effective_date employees kind company"),
  stack: words("domain scanned_at http_status detected"),
  tech: words(`id name domain url logo country_code employee_count employee_count_range founded_year annual_revenue_usd industry linkedin_url
    num_jobs num_jobs_found num_jobs_last_30_days num_technologies technology_slugs technology_names technologies_found`),
  plan: words("query intent searches notes metadata"),
  account: words(`user_id email name auth_type plan month monthly_credits credits_used credits_remaining extra_credits max_results_per_request
    requests_per_second`),
  feedback: words("id received_at note"),
};

const LEVELS = words("entry_level mid_level senior director executive");
const LEVEL_WORDS = {
  junior: "entry_level", jr: "entry_level", intern: "entry_level", graduate: "entry_level", trainee: "entry_level", intermediate: "mid_level",
  middle: "mid_level", sr: "senior", staff: "director", principal: "director", manager: "director", head: "director", vp: "executive",
  chief: "executive", clevel: "executive",
};
const PAY_LEVELS = [...LEVELS, ...words("entry mid lead exec")];
const DIMENSIONS = words(`country region city metro seniority employment_type work_arrangement employer_type source occupation industry
  visa_sponsorship skill posted`);

const seniority = (choices) => ({ choices, shown: LEVELS, synonyms: LEVEL_WORDS });
const CHOICES = {
  seniority: seniority([...PAY_LEVELS, "internship", "associate"]),
  "employment-type": {
    choices: words("full-time part-time contract temporary internship"),
    synonyms: { ft: "full-time", pt: "part-time", contractor: "contract", freelance: "contract", temp: "temporary", intern: "internship" },
  },
  "work-arrangement": { choices: words("remote hybrid onsite"), synonyms: { wfh: "remote", inoffice: "onsite", office: "onsite", inperson: "onsite" } },
  by: { choices: DIMENSIONS, isList: true, synonyms: { date: "posted", month: "posted", week: "posted", day: "posted", state: "region", level: "seniority", technology: "skill" } },
  interval: { choices: words("day week month"), synonyms: { daily: "day", weekly: "week", monthly: "month" } },
  kind: { choices: words("layoff closure unknown") },
  mode: { choices: words("auto html render") },
  category: { choices: words("data_quality missing_data search_results tool_usability pricing other") },
  sections: { choices: SECTIONS, isList: true },
};

const SOURCES = words(`linkedin indeed cvlibrary resumelibrary ycombinator arbeitnow himalayas jobicy themuse remoteok workingnomads landingjobs
  remotive rise bayt wttj otta jobstreet seek hellowork jobsdb infojobs eures jobtech francetravail choisirleservicepublic mycareersfuture
  arbeitsagentur nhsjobs helloworkjp greenhouse workday ashby lever workable recruitee personio smartrecruiters oracle icims successfactors
  breezy paylocity manatal jobscore teamtailor pinpoint hirehive bamboohr eploy applicantpro jazzhr hireology adp dayforce careerplug occupop
  oleeo rippling digitalrecruiters werecruit talentsoft taleez flatchr`);
const SOURCE_ALIASES = words("yc breezyhr welcometothejungle bundesagentur helloworkjapan ceridian pandape beisen jibeapply brassring");

const isAbbreviation = (short, long) => {
  if (short.length < 2 || short[0] !== long[0]) return false;
  let at = 0;
  for (const char of long) if (char === short[at]) at += 1;
  return at === short.length;
};

export function similar(value, choices) {
  const word = letters(value);
  if (word.length < 2) return undefined;
  const bare = choices.map(letters);
  const typo = closest(word, bare);
  const found = typo !== undefined && (word.length > 3 || typo.length <= word.length) ? typo
    : bare.find((choice) => choice.startsWith(word) || (choice.length > 3 && word.startsWith(choice))) ?? bare.find((choice) => isAbbreviation(word, choice));
  return choices[bare.indexOf(found)];
}

export function knownSource(value) {
  return SOURCES.includes(letters(value)) || SOURCE_ALIASES.includes(letters(value));
}

export const similarSource = (value) => similar(value, SOURCES);

export const knownLevel = (value) => CHOICES.seniority.choices.some((choice) => letters(choice) === letters(value));
export const similarLevel = (value) => LEVEL_WORDS[letters(value)] ?? similar(value, CHOICES.seniority.choices);

function wrongValue(label, value, guess, choices) {
  return usage(`${label} does not take "${value}".${guess ? ` Did you mean ${guess}?` : ""} Choose from ${choices.join(", ")}`);
}

function canonical(flag, value) {
  const { choices, shown = choices, synonyms = {} } = CHOICES[flag];
  const word = letters(value);
  const exact = choices.find((choice) => letters(choice) === word);
  if (exact) return exact;
  if (flag === "by" && ["company", "companies", "employer"].includes(word)) {
    throw usage("--by does not take company. For jobs by company use jobspipe companies");
  }
  throw wrongValue(`--${flag}`, value, synonyms[word] ?? similar(value, choices), shown);
}

function canonicalList(flag, value) {
  if (!CHOICES[flag].isList) return canonical(flag, value.trim());
  return value.split(",").map((part) => part.trim()).filter(Boolean).map((part) => canonical(flag, part)).join(",");
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const TAKES_MOMENTS = ["jobs", "count", "companies"];

function isRealDay(text) {
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(text);
}

function dayMeant(value) {
  const [, year, month, day] = /^(\d{4})[-/. ]?(\d{1,2})[-/. ]?(\d{1,2})(?!\d)/.exec(value) ?? [];
  const text = `${year}-${month?.padStart(2, "0")}-${day?.padStart(2, "0")}`;
  return year && isRealDay(text) ? text : undefined;
}

function checkDate(command, flag, value) {
  if (DAY.test(value)) {
    if (!isRealDay(value)) throw usage(`--${flag} ${value} is not a day in the calendar`);
    return;
  }
  if (TAKES_MOMENTS.includes(command) && MOMENT.test(value) && Number.isFinite(Date.parse(value))) return;
  const guess = dayMeant(value);
  throw usage(`--${flag} needs a day as YYYY-MM-DD, not "${value}".${guess ? ` Did you mean ${guess}?` : ""}`);
}

function checkDates(command, flags) {
  for (const flag of ["since", "until"]) for (const value of all(flags, flag)) checkDate(command, flag, value);
  const [since, until] = [last(flags, "since"), last(flags, "until")];
  if (since && until && Date.parse(since) > Date.parse(until)) throw usage(`--since ${since} is after --until ${until}, so nothing can match`);
}

export function selectedFields(flags) {
  return all(flags, "select").flatMap((list) => list.split(",")).map((field) => field.trim()).filter(Boolean);
}

function checkFields(command, flags) {
  const fields = FIELDS[command];
  const wrong = selectedFields(flags).find((field) => !fields.includes(field));
  if (wrong === undefined) return;
  const parent = wrong.split(".")[0];
  const guess = fields.includes(parent) ? parent : similar(wrong, fields);
  if (guess) throw usage(`--select has no field "${wrong}" for ${command}. Did you mean ${guess}?`);
  const shown = fields.slice(0, 30);
  throw usage(`--select has no field "${wrong}" for ${command}. Choose from ${shown.join(", ")}${fields.length > shown.length ? " and more, see https://jobspipe.dev/docs" : ""}`);
}

function checkGrouping(flags) {
  const by = all(flags, "by").flatMap((list) => list.split(","));
  if (by.length > 2) throw usage("--by takes one or two dimensions");
  if (new Set(by).size < by.length) throw usage(`--by names ${by[0]} twice. Name each dimension once`);
  if (flags.interval && by.length && !by.includes("posted")) throw usage("--interval only works with --by posted");
}

export function checkValues(command, flags) {
  checkFields(command, flags);
  checkDates(command, flags);
  const checked = { ...flags };
  for (const flag of Object.keys(CHOICES)) if (flags[flag]) checked[flag] = flags[flag].map((value) => canonicalList(flag, value));
  if (command === "salary" && checked.seniority) {
    const wrong = checked.seniority.find((level) => !PAY_LEVELS.includes(level));
    if (wrong) throw wrongValue("--seniority", wrong, undefined, LEVELS);
  }
  if (command === "count") checkGrouping(checked);
  return checked;
}

function respelled(flags, checked) {
  const flag = Object.keys(CHOICES).find((name) => name !== "work-arrangement" && flags[name] && flags[name].join() !== checked[name].join());
  if (!flag) return undefined;
  const at = flags[flag].findIndex((value, i) => value !== checked[flag][i]);
  return `--${flag} "${flags[flag][at]}" is sent as it is. The usual spelling is ${checked[flag][at]}`;
}

function sourceTypo(flags) {
  for (const flag of ["source", "exclude-source"]) {
    const wrong = all(flags, flag).find((value) => !knownSource(value) && similarSource(value));
    if (wrong) return `--${flag} "${wrong}" may not be a source name. Did you mean ${similarSource(wrong)}?`;
  }
  return undefined;
}

export function likelyTypo(command, flags) {
  try {
    return respelled(flags, checkValues(command, flags)) ?? sourceTypo(flags);
  } catch (error) {
    return error.message.split(" Choose from ")[0];
  }
}
