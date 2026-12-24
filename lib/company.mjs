import { callRecorded } from "./calls.mjs";
import { callApi } from "./client.mjs";
import { costOf, mostOf, upTo } from "./cost.mjs";
import { CliError, EXIT, usage } from "./errors.mjs";
import { cleanText } from "./table.mjs";

const LOOKUP_CREDITS = 3;
const LISTED = 5;
const LONGEST_NAME = 100;
const SHORTEST_NAME = 2;

const KEY = /^(\d{1,20}|g-[a-z0-9]{20})$/i;
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const LEGAL_SUFFIX = /\s+(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|srl|bv|ag|lp|llp|pty|pvt|group|holdings)$/;
const SECOND_LEVEL = new Set(["ac", "co", "com", "edu", "gov", "govt", "ltd", "me", "mil", "net", "nhs", "org", "plc", "sch"]);

export const clean = cleanText;

export function websiteHost(text) {
  const address = String(text ?? "").trim().replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
  const host = address.slice(address.lastIndexOf("@") + 1).replace(/:\d+$/, "").toLowerCase();
  return host.length <= 253 && HOST.test(host) ? host : undefined;
}

export const isKey = (text) => KEY.test(text);

function rootLabels(host) {
  const labels = host.split(".");
  const isNested = labels.length > 2 && labels.at(-1).length === 2 && SECOND_LEVEL.has(labels.at(-2));
  return labels.slice(isNested ? -3 : -2);
}

const rootOf = (host) => rootLabels(host).join(".");

function comparable(name) {
  const words = clean(name).toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  return words.replace(LEGAL_SUFFIX, "").trim();
}

const letters = (text) => text.replace(/ /g, "").length;

export function lookupCredits(text) {
  return !isKey(text.trim()) && websiteHost(text) ? LOOKUP_CREDITS : 0;
}

async function suggest(context, text) {
  const { candidates } = await callApi(context, { method: "GET", path: `/v1/companies/suggest?${new URLSearchParams({ q: text })}`, credits: 0 });
  return (candidates ?? []).filter(({ key }) => isKey(key));
}

function notFound(message) {
  return new CliError(EXIT.runtime, "NOT_FOUND", message);
}

function choice({ key, name, domain, jobs }) {
  return { key, name: clean(name), domain: websiteHost(domain) ?? null, jobs, command: `jobspipe brief ${key}` };
}

function choiceLine(candidate) {
  const { name, domain, jobs, command } = choice(candidate);
  const country = clean(candidate.hq_country);
  const facts = [name, domain, country, `${jobs} open ${jobs === 1 ? "role" : "roles"}`].filter(Boolean);
  return `${command}  ${facts.join(", ")}`;
}

function ambiguous(text, candidates) {
  const listed = candidates.slice(0, LISTED);
  const message = `"${clean(text)}" is not one exact company. Pick one:`;
  return new CliError(EXIT.usage, "AMBIGUOUS_COMPANY", message, { candidates: listed.map(choice) }, listed.map(choiceLine));
}

function found({ key, name, domain, jobs }) {
  return { key, name: clean(name), domain: websiteHost(domain), jobs, credits: 0 };
}

async function resolveName(context, text) {
  const wanted = comparable(text);
  if (letters(wanted) < SHORTEST_NAME) throw usage("a company name needs at least two letters or digits. A website such as stripe.com works too");
  if (text.length > LONGEST_NAME) throw usage(`a company name can have at most ${LONGEST_NAME} characters`);
  const candidates = await suggest(context, text);
  const exact = candidates.filter(({ name }) => comparable(name) === wanted);
  if (exact.length === 1) return found(exact[0]);
  if (candidates.length) throw ambiguous(text, exact.length ? exact : candidates);
  throw notFound(`no company with open postings has a name starting with "${clean(text)}". Try its website, e.g. jobspipe brief stripe.com`);
}

async function lookUp(context, host, candidates) {
  const { lookupBudget = Infinity } = context;
  if (lookupBudget < LOOKUP_CREDITS) {
    throw new CliError(EXIT.limit, "CREDIT_LIMIT", `finding the company behind ${host} costs up to ${LOOKUP_CREDITS} more credits, over --max-credits. Nothing was charged. Its name or key is free to look up`);
  }
  try {
    return await callRecorded(context, { method: "GET", path: `/v1/companies/${encodeURIComponent(host)}`, credits: LOOKUP_CREDITS, label: `${host}, website lookup` });
  } catch (error) {
    if (error.code !== "NOT_FOUND") throw error;
    throw candidates.length ? ambiguous(host, candidates) : notFound(`no company found for ${host}. Nothing was charged`);
  }
}

const withoutWww = (host) => host.replace(/^www\./, "");
const squeezed = (text) => comparable(text).replace(/ /g, "");
const isNamedLike = (host) => ({ name }) => squeezed(name) === squeezed(host.split(".")[0]);

function confirmedFor(host, candidates) {
  const root = rootOf(host);
  const sites = candidates
    .filter(({ verified }) => verified)
    .map((candidate) => ({ candidate, site: withoutWww(websiteHost(candidate.domain) ?? "") }))
    .filter(({ site }) => site && rootOf(site) === root);
  const at = (wanted) => sites.filter(({ site }) => site === wanted).map(({ candidate }) => candidate);
  const onHost = at(host);
  if (onHost.length) return { place: host, exact: onHost, related: onHost };
  return { place: root, exact: at(root), related: sites.map(({ candidate }) => candidate) };
}

function chooseForHost(host, candidates) {
  const { place, exact, related } = confirmedFor(host, candidates);
  const pool = exact.length ? exact : related;
  const named = pool.filter(isNamedLike(place));
  if (named.length === 1) return named[0];
  const namesakes = candidates.filter(isNamedLike(place));
  if (exact.length === 1 && !namesakes.length) return exact[0];
  if (pool.length) throw ambiguous(host, [...new Set([...namesakes, ...pool])]);
  return undefined;
}

async function resolveHost(context, host) {
  const [label] = rootLabels(host);
  const candidates = label.length < SHORTEST_NAME ? [] : await suggest(context, label);
  const chosen = chooseForHost(withoutWww(host), candidates);
  if (chosen) return found(chosen);
  const company = await lookUp(context, host, candidates);
  const cost = costOf(company, LOOKUP_CREDITS);
  if (!isKey(company.key ?? "")) throw notFound(`${host} is known but has no job postings to show. The lookup cost ${upTo(cost, String)} credits`);
  return { key: company.key, name: clean(company.name), domain: websiteHost(company.domain), credits: mostOf(cost), cost };
}

export async function resolveCompany(context, text) {
  const asked = text.trim();
  if (isKey(asked)) return { key: asked.replace(/^G-/, "g-"), credits: 0 };
  const host = websiteHost(asked);
  return host ? resolveHost(context, host) : resolveName(context, asked);
}
