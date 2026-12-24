import { spawn } from "node:child_process";
import { emitKeypressEvents } from "node:readline";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";
import { all, lastInt } from "./args.mjs";
import { credential } from "./auth.mjs";
import { bar, change, sparkline } from "./charts.mjs";
import { callRecorded } from "./calls.mjs";
import { DATA_FLAGS } from "./commands.mjs";
import { clean, isKey, lookupCredits, resolveCompany, websiteHost } from "./company.mjs";
import { addCosts, costFields, costOf, mostOf, upTo, withCost } from "./cost.mjs";
import { CliError, EXIT, mayHaveBeenCharged, usage } from "./errors.mjs";
import { INTRO_FRAMES, LOGO_WIDTH, SWEEP_FRAMES, logoRows } from "./logo.mjs";
import { isRecord, recordsOf } from "./format.mjs";
import { settleInterrupted } from "./interrupt.mjs";
import { checkOutput, print, printAsSent } from "./output.mjs";
import { canDrawScreen, hasTrueColor } from "./screen.mjs";
import { escapeHidden, wrapText } from "./table.mjs";

const SECTIONS = ["header", "trends", "tech_changes", "layoffs"];
const PAGE_CREDITS = 3;
const WEEKS_SHOWN = 12;
const FUNCTIONS_SHOWN = 4;
const TECHNOLOGIES_SHOWN = 6;
const ENOUGH_TECH_DAYS = 45;
const JOBS_LISTED = 10;
const STACK_LISTED = 12;
const LOGO_COLS = 80;
const EARLY_INPUT_MS = 40;
const BURST_MS = 300;
const LABEL_WIDTH = 16;
const LONGEST_BAR = 24;
const WATCH_PAGE = "https://jobspipe.dev/dashboard/job/search";
const ANSI_PART = /(\x1b\[[\d;]*m)/;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const COMBINING = /[\p{M}\u200c\u200d]/u;

const count = (value) => value.toLocaleString("en-US");
const plural = (value, noun) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;
const today = () => new Date().toISOString().slice(0, 10);

const cellsOf = (character) => (COMBINING.test(character) ? 0 : WIDE.test(character) ? 2 : 1);
const plainWidth = (text) => [...text].reduce((total, character) => total + cellsOf(character), 0);

export function displayWidth(line) {
  return line.split(ANSI_PART).reduce((total, part, i) => total + (i % 2 ? 0 : plainWidth(part)), 0);
}

function clip(line, width, ascii) {
  if (displayWidth(line) <= width) return line;
  const mark = ascii ? "~" : "…";
  let left = Math.max(0, width - 1);
  let isFull = false;
  const kept = line.split(ANSI_PART).map((part, i) => {
    if (i % 2) return part;
    return [...part].filter((character) => {
      isFull ||= cellsOf(character) > left;
      if (isFull) return false;
      left -= cellsOf(character);
      return true;
    }).join("");
  });
  return `${kept.join("")}${mark}`;
}

function pad(text, width, ascii) {
  const fitted = clip(text, width, ascii);
  return fitted + " ".repeat(Math.max(0, width - displayWidth(fitted)));
}

function painter({ color, trueColor }) {
  const paint = (code) => (text) => (color && text ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: paint("1"), dim: paint("2"), purple: paint(trueColor ? "38;2;139;71;235" : "38;5;141") };
}

function hiringOf(trends) {
  const growth = trends?.momentum?.company_growth;
  return {
    weekly: recordsOf(trends?.share_index?.weeks).slice(-WEEKS_SHOWN).map((week) => week.company_new),
    changePercent: Number.isFinite(growth) ? (growth - 1) * 100 : undefined,
    functions: recordsOf(trends?.function_mix?.functions)
      .filter(({ recent }) => recent > 0)
      .sort((a, b) => b.recent - a.recent)
      .slice(0, FUNCTIONS_SHOWN)
      .map(({ job_function, recent }) => ({ name: clean(job_function), recent })),
  };
}

function technologyOf(changes) {
  return {
    hasHistory: (changes?.observed_days ?? 0) >= ENOUGH_TECH_DAYS,
    names: recordsOf(changes?.new_technologies).map(({ name, slug }) => clean(name ?? slug)),
  };
}

function noticesOf(layoffs) {
  const { notices = 0, employees = 0 } = layoffs?.last_12_months ?? {};
  return { recent: notices, employees, lastDate: clean(recordsOf(layoffs?.notices)[0]?.notice_date) };
}

const totalCost = (page, company) => addCosts(costOf(page, PAGE_CREDITS), company.cost ?? { known: company.credits, unknown: 0 });

function missingIn(page) {
  const failed = page?.metadata?.failed;
  return SECTIONS.filter((section) => Array.isArray(failed) && failed.includes(section));
}

export function buildBrief(page, company) {
  const { header, trends, metadata = {} } = page;
  const domain = websiteHost(header?.domain) ?? websiteHost(header?.website) ?? company.domain;
  return {
    key: company.key,
    name: clean(header?.name) || company.name || company.key,
    domain,
    about: [header?.industry, header?.hq_city, header?.hq_country].map(clean).filter(Boolean).join(", "),
    openRoles: header?.open_jobs ?? trends?.footprint?.open_jobs ?? company.jobs,
    countries: header?.countries,
    hiring: hiringOf(trends),
    technology: technologyOf(page.tech_changes),
    notices: noticesOf(page.layoffs),
    missing: missingIn(page),
    credits: mostOf(totalCost(page, company)),
    cost: totalCost(page, company),
    isPaidAlready: Boolean(metadata.companies_already_paid),
    remaining: metadata.credits_remaining,
  };
}

const UNREADABLE = "could not be read";

function openRolesText({ openRoles, countries }) {
  if (openRoles === undefined) return UNREADABLE;
  return `${count(openRoles)}${countries > 1 ? ` in ${countries} countries` : ""}`;
}

function technologyText({ technology, missing }) {
  if (missing.includes("tech_changes")) return UNREADABLE;
  const { names, hasHistory } = technology;
  if (!names.length) return hasHistory ? "no new technology" : "too little history to say";
  const more = names.length - TECHNOLOGIES_SHOWN;
  return `${names.slice(0, TECHNOLOGIES_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

function noticesText({ notices, missing }) {
  if (missing.includes("layoffs")) return UNREADABLE;
  const { recent, employees, lastDate } = notices;
  if (recent) return `${plural(recent, "US notice")} in 12 months${employees ? `, ${count(employees)} people` : ""}`;
  return lastDate ? `none in 12 months, last US notice ${lastDate}` : "no US notices found";
}

function weeklyText({ hiring, missing }, { purple, dim }, ascii) {
  if (missing.includes("trends")) return UNREADABLE;
  const { weekly } = hiring;
  if (!weekly.length) return "too little history to say";
  return `${purple(sparkline(weekly, { ascii }))}${dim(`  ${plural(weekly.length, "week")}`)}`;
}

function creditsText({ credits, cost, isPaidAlready, remaining }) {
  const spent = !credits && isPaidAlready ? "0 credits, already paid this month" : `${upTo(cost, (most) => plural(most, "credit"))} spent`;
  return remaining === undefined ? spent : `${spent}, ${count(remaining)} left`;
}

function spread(left, right, width, ascii) {
  if (!right) return clip(left, width, ascii);
  const room = width - displayWidth(right) - 2;
  return room < 12 ? clip(left, width, ascii) : `${pad(left, room, ascii)}  ${right}`;
}

function barLines(rows, width, { purple }, ascii) {
  const labelWidth = Math.min(22, Math.max(...rows.map(({ label }) => displayWidth(label)))) + 1;
  const largest = Math.max(...rows.map(({ value }) => value));
  const countWidth = Math.max(...rows.map(({ value }) => count(value).length));
  const room = Math.max(1, Math.min(LONGEST_BAR, width - labelWidth - countWidth - 3));
  return rows.map(({ label, value }) => `${pad(label, labelWidth, ascii)} ${purple(bar(value, largest, room, { ascii }).padEnd(room))}  ${count(value).padStart(countWidth)}`);
}

function briefPanel(brief, width, paint, ascii) {
  const { changePercent, functions } = brief.hiring;
  const moved = change(changePercent, { ascii });
  const row = (label, value) => `${pad(label, LABEL_WIDTH, ascii)}${value}`;
  return [
    spread(`${paint.bold(brief.name)}  ${brief.domain ?? ""}`.trimEnd(), moved && `hiring ${paint.purple(moved)}`, width, ascii),
    spread(paint.dim(brief.about), moved && paint.dim("4 weeks vs 4 before"), width, ascii),
    "",
    row("Open roles", paint.bold(openRolesText(brief))),
    row("New each week", weeklyText(brief, paint, ascii)),
    row("New in 30 days", technologyText(brief)),
    row("US layoffs", noticesText(brief)),
    ...(functions.length
      ? ["", paint.dim("New roles by function, last 4 weeks"), ...barLines(functions.map(({ name, recent }) => ({ label: name, value: recent })), width, paint, ascii)]
      : []),
    "",
    paint.dim(creditsText(brief)),
  ];
}

function besideLogo(panel, style) {
  const art = ["", ...logoRows(INTRO_FRAMES + SWEEP_FRAMES, style.trueColor)];
  const blank = " ".repeat(LOGO_WIDTH);
  return Array.from({ length: Math.max(panel.length + 1, art.length) }, (_, i) => `  ${art[i] || blank}  ${panel[i - 1] ?? ""}`.trimEnd());
}

function layoutOf(cols, style) {
  const hasLogo = cols >= LOGO_COLS && style.color && !style.ascii;
  return { hasLogo, width: Math.max(1, hasLogo ? cols - LOGO_WIDTH - 5 : cols - 3) };
}

export function briefLines(brief, { cols, style, footer = [] }) {
  const { hasLogo, width } = layoutOf(cols, style);
  const panel = [...briefPanel(brief, width, painter(style), style.ascii), ...footer].map((line) => clip(line, width, style.ascii));
  return hasLogo ? besideLogo(panel, style) : ["", ...panel.map((line) => `  ${line}`.trimEnd())];
}

function capitalized(text) {
  return text[0].toUpperCase() + text.slice(1);
}

function summaryOf(brief) {
  const { name, domain, openRoles, hiring, notices, missing } = brief;
  const size = Math.round(Math.abs(hiring.changePercent));
  const moved = size ? `${hiring.changePercent > 0 ? "up" : "down"} ${size}%` : "level";
  const layoffs = notices.recent || notices.lastDate ? `US layoffs: ${noticesText(brief)}` : "No US layoff notices found";
  const spent = `${upTo(brief.cost, (most) => plural(most, "credit"))} spent${brief.remaining === undefined ? "" : `, ${brief.remaining} left`}`;
  return [
    openRoles !== undefined && `${name}${domain ? ` (${domain})` : ""} has ${plural(openRoles, "open role")}`,
    hiring.changePercent !== undefined && `New roles are ${moved}, last 4 full weeks against the 4 before`,
    !missing.includes("layoffs") && layoffs,
    missing.length && `Missing: ${missing.join(", ")}`,
    spent,
  ].filter(Boolean).map(capitalized).join(". ");
}

function present(record, fields) {
  return Object.fromEntries(fields.filter((field) => ![undefined, null, ""].includes(record?.[field])).map((field) => [field, typeof record[field] === "string" ? clean(record[field]) : record[field]]));
}

const HEADER_FIELDS = ["key", "name", "domain", "industry", "hq_city", "hq_country", "employee_count", "open_jobs", "countries", "last_posted"];
const NOTICES_FOR_AGENTS = 3;

function compactPage({ header, trends, tech_changes: technology, layoffs }) {
  const functions = recordsOf(trends?.function_mix?.functions).slice(0, FUNCTIONS_SHOWN + 1).map((row) => present(row, ["job_function", "recent", "prior"]));
  const notices = recordsOf(layoffs?.notices).slice(0, NOTICES_FOR_AGENTS).map((row) => present(row, ["notice_date", "state", "employees", "kind"]));
  return {
    ...(header && { header: present(header, HEADER_FIELDS) }),
    ...(trends && { trends: { momentum: present(trends.momentum, ["company_growth", "industry_growth", "percentile"]), function_mix: { functions } } }),
    ...(technology && { tech_changes: { new_technologies: recordsOf(technology.new_technologies).map((row) => present(row, ["slug", "name", "first_seen", "jobs"])) } }),
    ...(layoffs && { layoffs: { last_12_months: layoffs.last_12_months, ...(notices.length && { notices }) } }),
  };
}

const isGroup = (key) => key.startsWith("g-");

const jobsCommand = (key) => `jobspipe jobs '{"company_key_or":["${key}"]}' --max-results ${JOBS_LISTED}`;

function nextCommands({ key, domain }) {
  return [
    ...(isGroup(key) ? [] : [jobsCommand(key)]),
    ...(domain ? [`jobspipe stack ${domain}`] : []),
    `jobspipe company ${key}`,
  ];
}

function agentData(page, flags) {
  const fields = all(flags, "select").flatMap((list) => list.split(",")).map((field) => field.trim()).filter(Boolean);
  if (fields.length) return Object.fromEntries(fields.filter((field) => field in page).map((field) => [field, page[field]]));
  return flags.full ? page : compactPage(page);
}

export function agentText(page, company, flags) {
  const brief = buildBrief(page, company);
  const { missing: failed, cost, remaining } = brief;
  const metadata = { ...costFields(cost), credits_remaining: remaining, ...(failed.length && { failed }) };
  const rows = Object.entries(agentData(page, flags)).map(([name, value]) => `${JSON.stringify(name)}:${JSON.stringify(value)}`);
  return escapeHidden(`{"summary":${JSON.stringify(summaryOf(brief))},"data":{\n${rows.join(",\n")}\n},"next":${JSON.stringify(nextCommands(brief))},"metadata":${JSON.stringify(metadata)}}\n`);
}

export function openCommand(url, platform = process.platform) {
  if (!/^https?:\/\/[^\s"'`]+$/i.test(url)) return undefined;
  if (platform === "darwin") return ["open", [url]];
  return platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
}

function openInBrowser(url) {
  const command = openCommand(url);
  if (!command) return;
  const child = spawn(...command, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

const VIEWS = {
  j: {
    title: "Newest open roles",
    credits: JOBS_LISTED,
    what: `the ${JOBS_LISTED} newest roles`,
    request: ({ key }) => !isGroup(key) && { method: "POST", path: "/v1/jobs/search", body: { company_key_or: [key], limit: JOBS_LISTED } },
    refusal: "roles of a whole group cannot be listed at once",
    isRow: ({ job_title: title }) => typeof title === "string",
    lines({ data }, width, paint, ascii, { key }) {
      const jobs = recordsOf(data).filter(this.isRow);
      if (!jobs.length) return ["no open roles found"];
      const placeWidth = Math.floor(width * 0.3);
      const rows = jobs.map((job) => `${pad(clean(job.job_title), width - placeWidth - 14, ascii)}  ${pad(clean(job.location), placeWidth, ascii)}  ${paint.dim(clean(job.date_posted).slice(0, 10))}`);
      return [...rows, "", paint.dim("Links and details, rows already paid for stay free this month:"), jobsCommand(key)];
    },
  },
  t: {
    title: "Technologies its job postings name most",
    credits: 3,
    what: "the tech stack",
    request: ({ domain }) => domain && { method: "GET", path: `/v1/companies/${encodeURIComponent(domain)}/technologies?limit=${STACK_LISTED}` },
    refusal: "no website is known, so its stack cannot be looked up",
    isRow: ({ technology, jobs }) => isRecord(technology) && (jobs === undefined || jobs === null || Number.isFinite(jobs)),
    lines({ data }, width, paint, ascii) {
      const found = recordsOf(data).filter(this.isRow);
      if (!found.length) return ["no technologies found"];
      return barLines(found.map(({ technology, jobs }) => ({ label: clean(technology.name ?? technology.slug), value: jobs ?? 0 })), width, paint, ascii);
    },
  },
};

function linesOf(view, answer, width, paint, ascii, brief) {
  const { isRow } = VIEWS[view];
  const isKnown = Array.isArray(answer?.data) && (!answer.data.length || recordsOf(answer.data).some(isRow));
  if (!isKnown) return undefined;
  try {
    return VIEWS[view].lines(answer, width, paint, ascii, brief);
  } catch {
    return undefined;
  }
}

const asSent = (answer) => escapeHidden(JSON.stringify(answer));
const UNKNOWN_SHAPE = "This version does not know the shape of this answer. It is printed whole when you leave:";

function unknownAnswers({ brief, answers }) {
  return Object.entries(answers).filter(([view, { answer }]) => !linesOf(view, answer, LOGO_COLS, painter({}), false, brief)).map(([, { answer }]) => asSent(answer));
}

const VIEW_KEYS = [["b", "back"], ["q", "quit"]];
const BRIEF_KEYS = [["j", "jobs"], ["t", "stack"], ["w", "watch"], ["o", "site"], ["q", "quit"]];

function keyHints(pairs, { bold, dim }) {
  return pairs.map(([key, action]) => `${bold(key)}${dim(` ${action}`)}`).join("  ");
}

function watchLines({ key }) {
  return [
    "Get told about new roles, by email, Slack or webhook:",
    `  1. Open ${WATCH_PAGE}`,
    "  2. Search for the company and save the search as a signal",
    "",
    "Or ask what changed since a day, for 3 credits:",
    `  jobspipe changes ${key} --since ${today()}`,
  ];
}

function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const joined = `${lines.at(-1)} ${word}`.trim();
    if (displayWidth(joined) <= width || !lines.at(-1)) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

function bodyOf(view, answer, width, paint, ascii, brief) {
  return linesOf(view, answer, width, paint, ascii, brief) ?? [...wrap(UNKNOWN_SHAPE, width), "", ...wrapText(asSent(answer), width)];
}

export function viewLines({ brief, view, answers, note, isOpen }, { cols, style }) {
  const paint = painter(style);
  const width = view ? Math.max(1, cols - 4) : layoutOf(cols, style).width;
  const noteLines = note ? note.split("\n").flatMap((line) => wrap(line, width)) : [];
  const footer = [...noteLines, isOpen && keyHints(view ? VIEW_KEYS : BRIEF_KEYS, paint)].filter(Boolean);
  if (!view) return { lines: briefLines(brief, { cols, style, footer }), noteLines };
  const title = view === "w" ? "Watch this company" : VIEWS[view].title;
  const body = view === "w" ? watchLines(brief) : bodyOf(view, answers[view].answer, width, paint, style.ascii, brief);
  const lines = ["", `${paint.bold(brief.name)}  ${title}`, "", ...body, "", ...footer].map((line) => (line ? `  ${clip(line, width, style.ascii)}` : ""));
  return { lines, noteLines };
}

const drawnText = (line) => line.split(ANSI_PART).filter((_part, i) => i % 2 === 0).join("").trimEnd();

function isDrawnWhole(noteLines, lines, cols) {
  const drawn = lines.filter((line) => displayWidth(line) <= cols).map(drawnText);
  return noteLines.every((note) => drawn.some((line) => line.endsWith(note)));
}

function keyName({ name, ctrl, sequence }) {
  if (ctrl) return name === "c" ? "ctrl-c" : undefined;
  return name ?? sequence;
}

const isPlainEnter = ({ name, sequence, ctrl, meta, shift }) => name === "return" && sequence === "\r" && !ctrl && !meta && !shift;

function runKeys(brief, { context, budget, io, style }) {
  const { stdin, stdout, openUrl, exit, now } = io;
  let state = { brief, answers: {}, isOpen: true };
  let spent = brief.credits;
  let drawn = 0;
  let drawnCols = stdout.columns;
  let lastKeyAt = -Infinity;

  const draw = () => {
    const cols = stdout.columns || LOGO_COLS;
    const { lines: all, noteLines } = viewLines(state, { cols, style });
    const lines = all.slice(0, Math.max(0, stdout.rows - 1));
    if (state.asking && !isDrawnWhole(noteLines, lines, cols)) return update({ note: "The window is too small to show the price, so nothing is bought" });
    const back = drawn && stdout.columns >= drawnCols ? `\x1b[${drawn}A` : "";
    stdout.write(`\x1b[?2026h${back}${lines.map((line) => `\r${line}\x1b[K\r\n`).join("")}\x1b[J\x1b[?2026l`);
    drawn = lines.length;
    drawnCols = stdout.columns;
  };
  const update = (changes) => {
    state = { ...state, note: undefined, asking: undefined, ...changes };
    draw();
  };

  async function buy(key) {
    const { credits, request, what } = VIEWS[key];
    update({ isBusy: true, note: `Getting ${what}...` });
    let answer;
    try {
      answer = await callRecorded(context, { ...request(brief), credits, label: `${brief.name}, ${what}` });
    } catch (error) {
      if (mayHaveBeenCharged(error)) spent += credits;
      return update({ isBusy: false, note: clean(error.message) });
    }
    const cost = costOf(answer, credits);
    spent += mostOf(cost);
    return update({ isBusy: false, view: key, answers: { ...state.answers, [key]: { answer } }, note: `${capitalized(upTo(cost, (most) => plural(most, "credit")))} spent` });
  }

  function askOrShow(key) {
    const { credits, request, refusal, what } = VIEWS[key];
    if (state.answers[key]) return update({ view: key });
    if (!request(brief)) return update({ note: capitalized(refusal) });
    if (spent + credits > budget) return update({ note: `Up to ${credits} credits more is over --max-credits ${budget}` });
    return update({ asking: key, note: `${capitalized(what)}: up to ${credits} credits.\nEnter buys, any other key cancels` });
  }

  function openSite() {
    if (!brief.domain) return update({ note: "No website is known" });
    const url = new URL(`https://${brief.domain}`).href;
    openUrl(url);
    return update({ note: `Opening ${url}` });
  }

  return new Promise((resolve) => {
    const showCursor = () => stdout.write("\x1b[?25h");
    const stopFor = (code) => () => {
      close();
      settleInterrupted();
      exit(code);
    };
    const onTerminate = stopFor(143);
    const onHangup = stopFor(129);
    function close() {
      stdin.off("keypress", onKey);
      stdout.off("resize", draw);
      process.off("exit", showCursor);
      process.off("SIGTERM", onTerminate);
      process.off("SIGHUP", onHangup);
      stdin.setRawMode(false);
      stdin.pause();
      update({ isOpen: false });
      for (const text of unknownAnswers(state)) stdout.write(`${text}\n`);
      showCursor();
    }
    function onKey(_text, pressed) {
      const key = keyName(pressed);
      const isInBurst = now() - lastKeyAt < BURST_MS;
      lastKeyAt = now();
      if (key === "ctrl-c") return stopFor(EXIT.interrupted)();
      if (state.isBusy) return undefined;
      if (pressed.meta) state = { ...state, asking: undefined };
      if (key === "q") {
        close();
        return resolve();
      }
      if (state.asking && isPlainEnter(pressed)) return isInBurst ? undefined : buy(state.asking);
      if (Object.hasOwn(VIEWS, key ?? "")) return askOrShow(key);
      if (key === "w") return update({ view: "w" });
      if (key === "o") return openSite();
      return update({ view: ["b", "escape"].includes(key) ? undefined : state.view });
    }
    process.on("exit", showCursor);
    process.on("SIGTERM", onTerminate);
    process.on("SIGHUP", onHangup);
    emitKeypressEvents(stdin);
    stdin.on("keypress", onKey);
    stdout.on("resize", draw);
    stdout.write("\x1b[?25l");
    draw();
  });
}

function terminalStyle({ env, stdout }) {
  const isDumb = env.TERM === "dumb";
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || "utf-8";
  return {
    color: Boolean(stdout.isTTY) && !isDumb && !env.NO_COLOR,
    trueColor: hasTrueColor(env),
    ascii: isDumb || !/utf-?8/i.test(locale),
  };
}

function takesKeys({ env, stdin, stdout }, lines) {
  return Boolean(stdin.isTTY && stdout.isTTY) && stdout.columns >= LOGO_COLS && stdout.rows > lines.length + 3 && canDrawScreen(env, stdout.columns, stdout.rows);
}

async function dropEarlyInput(stdin) {
  let isInterrupted = false;
  const drop = (chunk) => (isInterrupted ||= String(chunk).includes("\x03"));
  stdin.setRawMode(true);
  stdin.on("data", drop);
  stdin.resume();
  await sleep(EARLY_INPUT_MS);
  await nextTurn();
  stdin.off("data", drop);
  return { isInterrupted };
}

async function openKeys(brief, options) {
  const { stdin, exit } = options.io;
  const { isInterrupted } = await dropEarlyInput(stdin);
  if (!isInterrupted) return runKeys(brief, options);
  stdin.setRawMode(false);
  stdin.pause();
  return exit(EXIT.interrupted);
}

function pageRequest(key) {
  return { method: "GET", path: `/v1/jobs/companies/${key}?${new URLSearchParams({ sections: SECTIONS.join(",") })}` };
}

function preview(text, budget) {
  const lookup = lookupCredits(text);
  const isKnownKey = isKey(text);
  const total = lookup + PAGE_CREDITS;
  return {
    dry_run: true,
    requests: [
      ...(isKnownKey ? [] : [{ method: "GET", path: "/v1/companies/suggest", max_credits: 0 }]),
      ...(lookup ? [{ method: "GET", path: `/v1/companies/${websiteHost(text)}`, max_credits: lookup, only_if: "the free suggestions do not confirm the website" }] : []),
      { ...pageRequest(isKnownKey ? text : "{key}"), max_credits: PAGE_CREDITS },
    ],
    estimated_max_credits: total,
    ...(budget !== undefined && { max_credits: budget, within_budget: total <= budget }),
  };
}

function defaultMode(flags) {
  if (flags.json || flags.jsonl || flags.output) return "json";
  if (flags.agent) return "agent";
  return process.stdout.isTTY ? "human" : "json";
}

function companyArgument(positionals) {
  const [text, extra] = positionals;
  if (!text?.trim()) throw usage("missing the company, e.g. jobspipe brief stripe.com");
  if (extra !== undefined) throw usage(`unexpected argument "${extra}". Put quotes around a name with spaces`);
  return text.trim();
}

async function whileWaiting({ stderr }, isShown, work) {
  if (!isShown || !stderr.isTTY) return work();
  stderr.write("Reading the brief...");
  try {
    return await work();
  } finally {
    stderr.write("\r\x1b[K");
  }
}

function afterLookup({ key, credits, cost }) {
  if (!credits) return undefined;
  const command = `jobspipe brief ${key}`;
  const charged = cost.unknown ? costFields(cost) : { credits_charged: credits };
  return {
    note: `Finding the company by its website cost ${upTo(cost, String)} credits. To read its page without paying for that again, run ${command}`,
    details: { ...charged, next_command: command },
  };
}

function withLookup(error, { note, details }) {
  const message = error.code === "SPENDING_PAUSED" ? error.message.replace("nothing was sent and nothing was charged", "the page was not read") : error.message;
  const told = new CliError(error.exit, error.code, `${message}. ${note}`, { ...details, ...error.details }, error.lines);
  told.mayBeCharged = error.mayBeCharged;
  return told;
}

async function readPage(context, company) {
  const after = afterLookup(company);
  try {
    return await callRecorded(context, { ...pageRequest(company.key), credits: PAGE_CREDITS, label: company.name ?? company.key, after });
  } catch (error) {
    throw after && error instanceof CliError ? withLookup(error, after) : error;
  }
}

function shortenForAgents(error) {
  if (error.code === "AMBIGUOUS_COMPANY") error.message = error.message.replace(/ Pick one:$/, " Run the command of one candidate");
  return error;
}

function partial({ missing, key }) {
  return new CliError(EXIT.partial, "PARTIAL_RESULT", `these parts could not be read: ${missing.join(", ")}. Try again with jobspipe brief ${key}`, { retryable: true });
}

function writeLaidOut({ stdout, stderr }, page, layOut) {
  let text;
  try {
    text = layOut();
  } catch {
    return printAsSent(page, { emit: (text) => stdout.write(text), stderr });
  }
  stdout.write(text);
}

async function showLaidOut(page, company, options) {
  let brief;
  let lines;
  const { stdout, stderr } = options.io;
  const style = terminalStyle(options.io);
  try {
    brief = buildBrief(page, company);
    lines = briefLines(brief, { cols: stdout.columns || LOGO_COLS, style });
  } catch {
    return printAsSent(page, { emit: (text) => stdout.write(text), stderr });
  }
  if (takesKeys(options.io, lines)) return openKeys(brief, { ...options, style });
  stdout.write(`${lines.join("\n")}\n`);
}

async function run(flags, positionals, { mode = defaultMode(flags), ...overrides } = {}) {
  const text = companyArgument(positionals);
  const io = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, env: process.env, now: () => performance.now(), openUrl: openInBrowser, exit: (code) => process.exit(code), ...overrides };
  checkOutput(flags);
  const budget = lastInt(flags, "max-credits");
  if (flags["dry-run"]) return void io.stdout.write(`${JSON.stringify(preview(text, budget), null, mode === "agent" ? undefined : 2)}\n`);
  if (budget < PAGE_CREDITS) throw new CliError(EXIT.limit, "CREDIT_LIMIT", `a brief costs up to ${PAGE_CREDITS} credits, over --max-credits ${budget}. Nothing was sent`);
  const context = { flags, token: await credential(flags), command: "brief", lookupBudget: (budget ?? Infinity) - PAGE_CREDITS };
  const { company, page } = await whileWaiting(io, mode === "human", async () => {
    const found = await resolveCompany(context, text).catch((error) => {
      throw mode === "agent" ? shortenForAgents(error) : error;
    });
    return { company: found, page: await readPage(context, found) };
  });
  if (mode === "json") print({ ...page, metadata: withCost(page?.metadata, totalCost(page, company)) }, flags);
  else if (mode === "agent") writeLaidOut(io, page, () => agentText(page, company, flags));
  else await showLaidOut(page, company, { context, budget: budget ?? Infinity, io });
  const missing = missingIn(page);
  if (missing.length) throw partial({ missing, key: company.key });
}

export const briefCommand = {
  usage: "brief COMPANY [flags]",
  summary: "one company on one page: hiring, new tech and US layoff notices, 3 credits, or 6 for some websites",
  flags: DATA_FLAGS,
  run,
};
