const DAY_MS = 86_400_000;
export const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString();
const UUID = "6caa6709-30c2-436c-85a1-4d16f711393";

export function job(i, overrides = {}) {
  return {
    id: `${UUID}${i}`, job_title: "Senior Data Engineer", normalized_title: "Data Engineer", company: "Northwind Labs", company_domain: "northwind.example",
    company_object: { name: "Northwind Labs", employee_count: 60, founded: null }, employer_type: "employer",
    location: "San Francisco, California", short_location: "San Francisco, California", country_code: "US", country: "United States",
    countries: ["United States"], state_code: "California", cities: ["San Francisco"], remote: false, hybrid: null, seniority: "senior",
    employment_statuses: ["full_time"], date_posted: daysAgo(i), discovered_at: daysAgo(i), status: "active", closed_at: null,
    url: `https://jobs.ashbyhq.com/northwind/${UUID}${i}`, source_url: `https://jobs.ashbyhq.com/northwind/${UUID}${i}`, final_url: null,
    salary_string: "$150K - $190K a year", salary_currency: "USD", min_annual_salary: 150000, max_annual_salary: 190000,
    min_annual_salary_usd: 150000, max_annual_salary_usd: 190000, keyword_slugs: ["python", "sql"], technology_slugs: ["snowflake"],
    description: "We are looking for a data engineer. ".repeat(100), hiring_team: [], matching_words: [],
    sources: [{ provider: "ashby", url: `https://jobs.ashbyhq.com/northwind/${UUID}${i}`, seen_at: daysAgo(i) }],
    ...overrides,
  };
}

export const jobsPage = (count, metadata = {}) => ({
  metadata: {
    total_results: null, truncated_results: count, next_cursor: "eyJvIjo1fQ", next_delta_cursor: null, credits_charged: count, jobs_already_paid: 0,
    credits_remaining: 51170, credits_allowance: 60000, notices: [{ code: "more_results", message: "Send metadata.next_cursor as cursor." }],
    field_coverage: { min_salary_usd: { field: "salary", filled_pct: 31 } }, ...metadata,
  },
  data: Array.from({ length: count }, (_, i) => job(i + 1)),
});

const company = (key, overrides = {}) => ({
  key, name: `Company ${key}`, legal_name: null, lei: null, domain: `c${key}.example`, website: `https://c${key}.example`, logo: "https://x.example/l.png",
  linkedin_url: null, employee_count: 190000, revenue_usd: null, industry: "Software", hq_country: "US", hq_city: "Mountain View", employer_type: "employer",
  jobs: 305, jobs_in_subtree: 305, last_posted: "2026-10-07 06:40:00", countries: 12, depth: 0, parent_lei: null, has_children: false, children: [], ...overrides,
});

export const ANSWERS = {
  jobs: jobsPage(5),
  count: {
    metadata: { total_jobs: 1840, returned_groups: 3, truncated: false, group_by: ["seniority"], order: "jobs_desc", credits_charged: 5, credits_remaining: 9869 },
    data: [{ key: { seniority: "senior" }, jobs: 910, companies: 402 }, { key: { seniority: "mid" }, jobs: 610, companies: 355 }, { key: { seniority: null }, jobs: 320, companies: 190 }],
  },
  companies: {
    metadata: { total_companies: 40, returned_companies: 2, next_cursor: "abc", credits_charged: 6, companies_already_paid: 0 },
    data: [company(null, { name: "BIG HOLDING PLC", website: null, domain: null, jobs: 0, has_children: true, children: [company("9002", { depth: 1 })] }), company("9003")],
  },
  company: {
    key: "9999", found: true,
    header: { key: "9999", kind: "company", name: "Northwind Labs", description: "A small robotics startup.", domain: "northwind.example", logo: "https://x.example/l.png", employee_count: 60, industry: "Robotics", hq_country: "US", hq_city: "Mountain View", founded: 2015, open_jobs: 14, total_jobs: 6048, countries: 2, last_posted: "2026-10-07 06:40:00", parent_of: 0 },
    trends: {
      history_since: "2026-08-03",
      share_index: { weeks: Array.from({ length: 12 }, (_, i) => ({ week: `w${i}`, company_new: i, share_index: 100 })), recent_vs_prior: 1.1, sample: { n: 60, thin: false }, caveat: "c" },
      momentum: { industry: "Robotics", company_growth: 0.2, industry_growth: 0.1, relative_momentum_pct: 9.1, percentile: 80, peers: 40, sample: { n: 60, thin: false }, caveat: "c" },
      function_mix: { functions: [{ job_function: "Engineering", recent: 9, prior: 4, share_recent: 0.6, share_prior: 0.4, delta_pp: 20 }], labelled_recent: 15, labelled_prior: 10, sample: { n: 25, thin: false }, caveat: "c" },
      footprint: { open_jobs: 14, countries: [{ country_code: "US", open_jobs: 12, share: 0.86 }, { country_code: "DE", open_jobs: 2, share: 0.14 }], metros: [], sample: { n: 14, thin: false }, caveat: "c" },
    },
    subsidiaries: null, facts: { ownership: "Private", ticker: null, funding_total_usd: 25000000, last_funding_date: "2026-03", funding_rounds: [], officers: [], as_of: "2026-10-01" },
    tech_changes: { observed_days: 90, new_technologies: [{ slug: "ros", name: "ROS", first_seen: "2026-11-20", jobs: 3 }], trends: [], possibly_replaced: [], sample: { n: 60, thin: false }, caveat: "c" },
    offices: null, peers: { companies: [{ name: "Contoso", key: "77", open_jobs: 9 }], as_of: "2026-10-01" },
    layoffs: { notices: [], last_12_months: { notices: 1, employees: 142 }, caveat: "c" },
    hiring_monthly: { months: [{ month: "2026-09", new_postings: 5, closed_postings: 2, partial: false }, { month: "2026-10", new_postings: 8, closed_postings: 1, partial: true }], history_since: "2026-08-03", caveat: "c" },
    metadata: { sections: ["header"], generated_at: "2026-10-07T12:00:00.000Z", failed: [], credits_charged: 3, companies_already_paid: 0 },
  },
  changes: {
    company: { key: "9999", name: "Northwind Labs", domain: "northwind.example" }, since: "2026-11-09", until: "2026-12-09",
    roles_opened: { total: 6, by_function: [{ job_function: "engineering", postings: 4 }], newest: Array.from({ length: 10 }, (_, i) => ({ id: `9f2c1d7a4b3e8f6${i}`, title: "Robotics Engineer", location: "Mountain View, CA, US", posted_at: "2026-12-08" })) },
    roles_closed: { total: 0, newest: [] },
    technologies_first_seen: { total: 1, technologies: [{ slug: "ros", name: "ROS", first_seen: "2026-11-20", tier: "likely", jobs: 3 }] },
    layoffs: { total: 0, employees: 0, notices: [] },
    hiring_trend: { postings_in_window: 6, postings_in_previous_window: 4, change_pct: 50, previous_since: "2026-10-09" },
    summary: ["Northwind Labs posted 6 roles since 2026-11-09, most of them in engineering (4)."],
    metadata: { generated_at: "2026-12-09T12:00:00.000Z", history_since: "2026-08-03", not_available: [], credits_charged: 3, credits_remaining: 90 },
  },
  salary: { occupation_code: "2512", occupation_label: "Software Developers", window_days: 90, country: "US", count: 1843, currency: "USD", percentiles: { p10: 118000, p25: 140000, p50: 165000, p75: 192000, p90: 225000 }, confidence: "high", suppressed: false },
  layoffs: {
    data: [{ id: "8813620347113906411", state: "CA", employer: "Northwind Labs, Inc.", address: "500 Howard St", city: "San Francisco", county: "San Francisco", zip: "94105", notice_date: "2026-10-14", effective_date: "2026-12-13", employees: 142, kind: "layoff", company: { key: "3837186692681720328", name: "Northwind Labs", domain: "northwind.example" } }],
    metadata: { total_results: 7, returned_results: 1, next_offset: 1, credits_charged: 1, notices_already_paid: 0, credits_remaining: 12 },
  },
  stack: {
    domain: "stripe.com", scanned_at: "2026-10-07T11:58:03.000Z", http_status: 200,
    detected: [{ slug: "react", name: "React", categories: ["JavaScript frameworks"], confidence: 95, version: null, signals: [{ kind: "script", match: "react.js" }], description: "A library. ".repeat(20), website: "https://react.dev", icon: "react", pricing: ["open source"], saas: false, oss: true }],
  },
  tech: {
    metadata: { total_companies: null, truncated_companies: 1, credits_charged: 3, companies_already_paid: 0, credits_remaining: 40, next_cursor: null },
    data: [{ id: "3837186692681720328", name: "Contoso", domain: "contoso.example", url: "https://contoso.example", logo: null, country_code: "US", employee_count: 190000, industry: "Software", num_jobs: 9540, num_jobs_found: 214, num_jobs_last_30_days: 40, technology_slugs: ["snowflake"], technologies_found: [{ technology: { slug: "snowflake" }, tier: "confirmed", jobs: 214 }] }],
  },
  plan: {
    query: "senior rust jobs in Berlin", intent: "Senior Rust jobs in Berlin.",
    searches: [{ label: "Senior Rust titles", filters: { job_title_or: ["senior rust engineer"], city_or: ["Berlin"], job_country_code_or: ["DE"] } }, { label: "Rust in the text", filters: { description_or: ["it's rust"] } }],
    notes: ["No filter checks visa sponsorship."], metadata: { credits_charged: 0, planning_ms: 3120 },
  },
  account: { user_id: "usr_1", email: "dev@example.com", name: "Ada Developer", auth_type: "api_key", plan: "builder", month: "2026-10", monthly_credits: 10000, credits_used: 126, credits_remaining: 9874, extra_credits: 0, max_results_per_request: 100, requests_per_second: 5 },
  feedback: { id: "5d1f0c7e", received_at: "2026-10-25T10:00:00.000Z", note: "Thanks. A person reads every report." },
};

export const ARGS = {
  jobs: ["jobs", "--title", "data engineer", "--limit", "5"],
  count: ["count", "--by", "seniority", "--title", "rust"],
  companies: ["companies", "--title", "rust"],
  company: ["company", "9999"],
  changes: ["changes", "9999", "--since", "2026-11-09"],
  salary: ["salary", "--title", "data engineer", "--country", "US"],
  layoffs: ["layoffs", "--state", "CA", "--limit", "1"],
  stack: ["stack", "stripe.com"],
  tech: ["tech", "snowflake"],
  plan: ["plan", "senior rust jobs in Berlin"],
  account: ["account"],
  feedback: ["feedback", "Great"],
};
