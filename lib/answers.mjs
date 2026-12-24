import { groupedNumber, pick, plainNumber, plural, recordsOf } from "./format.mjs";
import { costOf, withCost } from "./cost.mjs";
import { explainMiss } from "./misses.mjs";
import { cleanText } from "./table.mjs";
import { selectedFields } from "./values.mjs";
import { VIEWS } from "./views.mjs";

const PAGING_FIELDS = ["cursor", "offset", "delta_cursor"];
const isSet = (value) => value !== null && value !== undefined;

export function costText(metadata, number = plainNumber) {
  const { credits_charged: charged, credits_charged_up_to: most, credits_remaining: left } = metadata ?? {};
  const parts = [];
  if (isSet(charged)) parts.push(`${plural(charged, ["credit", "credits"], number)} spent`);
  else if (isSet(most)) parts.push(`Up to ${plural(most, ["credit", "credits"], number)} spent`);
  if (isSet(left)) parts.push(`${number(left)} left`);
  return parts.join(", ");
}

function missLead(name, { result, positionals, isLaterPage, number }) {
  const [, many] = VIEWS[name].noun;
  if (isLaterPage) return `No more ${many}`;
  if (name === "company") return `No company has the key ${cleanText(positionals[0])}`;
  if (name === "salary") return `Too few postings state pay (${plural(result.count ?? 0, VIEWS.salary.noun, number)})`;
  if (name === "stack") return `No technologies found on ${cleanText(result.domain ?? positionals[0])}`;
  return `No ${many} ${name === "plan" ? "planned" : "matched"}`;
}

function shortMetadata(result, view) {
  const metadata = result.metadata ?? {};
  const notices = recordsOf(metadata.notices).filter(({ code }) => code !== "more_results").map(({ message }) => message);
  const kept = {
    next_cursor: metadata.next_cursor,
    next_offset: metadata.next_offset,
    truncated: metadata.truncated || undefined,
    credits_charged: metadata.credits_charged,
    credits_charged_up_to: metadata.credits_charged_up_to,
    credits_remaining: metadata.credits_remaining ?? undefined,
    failed: metadata.failed?.length ? metadata.failed : undefined,
    not_available: metadata.not_available?.length ? metadata.not_available : undefined,
    notes: view.notes?.(result),
    notices: notices.length ? notices : undefined,
  };
  return Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined));
}

function fullMetadata(result, view) {
  if (!view.isObject) return result.metadata ?? {};
  const rows = view.rows(result);
  const isWhole = rows.length === 1 && rows[0] === result;
  return isWhole ? result.metadata ?? {} : Object.fromEntries(Object.entries(result).filter(([, value]) => value !== rows));
}

function withoutMetadata({ metadata: _metadata, ...record }) {
  return record;
}

function priced(result, { credits }) {
  const { metadata } = result;
  const isPriced = isSet(metadata?.credits_charged) || isSet(metadata?.credits_charged_up_to);
  return isPriced || !credits ? metadata : withCost(metadata, costOf(result, credits));
}

export function answerFor(name, { result, request, flags, positionals, first = 1, isSaved = false, canContinue = false }) {
  const view = VIEWS[name];
  const rows = view.rows(result);
  const fields = selectedFields(flags);
  const isLaterPage = first > 1 || PAGING_FIELDS.some((field) => request.body?.[field]) || request.body?.page > 1 || Number(flags.offset?.at(-1)) > 0;
  const context = { result, request, flags, positionals, first, isSaved, canContinue, rows, isLaterPage };
  const isMiss = !rows.length;
  const metadata = priced(result, request);
  const miss = isMiss && !isLaterPage ? explainMiss(name, context) : undefined;
  const summarize = (number) => {
    const lead = isMiss ? missLead(name, { ...context, number }) : view.lead({ ...context, number });
    return [lead, costText(metadata, number)].filter(Boolean).join(". ");
  };
  const records = fields.length && view.isObject ? [result] : rows;
  const data = fields.length ? records.map((row) => pick(row, fields)) : flags.full ? records.map((row) => (row === result ? withoutMetadata(row) : row)) : records.map(view.brief);
  return {
    view,
    context,
    isMiss,
    fields,
    summary: summarize(plainNumber),
    readableSummary: summarize(groupedNumber),
    readableCost: costText(metadata, groupedNumber),
    data,
    isTrimmed: !fields.length && !flags.full,
    hints: miss?.hints ?? [],
    next: (miss ? miss.next : isMiss ? [] : view.next(context)).filter(Boolean),
    metadata: flags.full ? fullMetadata(result, view) : shortMetadata({ ...result, metadata }, view),
  };
}

export function linksOf(name, result) {
  const { rows, label, link } = VIEWS[name];
  return link ? rows(result).map((row) => ({ label: cleanText(label(row)), url: link(row) || null })) : undefined;
}
