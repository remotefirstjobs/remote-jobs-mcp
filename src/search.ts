import { createHash } from "node:crypto";
import { ApiError, RequestBudget, type ApiClient } from "./api.js";
import { CATEGORY_INPUT_MAP, categoryByValue, LIMITS, MAX_PAGE, PAGE_SIZE, REGIONS, type Region } from "./constants.js";
import { duplicateKey, salaryForFilter, type Job } from "./jobs.js";
import type { SearchSessions } from "./sessions.js";
import type { JobStore } from "./store.js";
import { siteUrl } from "./utm.js";

export interface SearchInput {
  query?: string | undefined;
  category?: string | undefined;
  seniority?: string[] | undefined;
  countries?: string[] | undefined;
  region?: Region | undefined;
  min_salary_usd?: number | undefined;
  salary_floor_usd?: number | undefined;
  posted_within_days?: number | undefined;
  title_must_include?: boolean | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface Cursor {
  page: number;
  offset: number;
  search: string;
  chain: string;
}

export interface SearchOutcome {
  query: string | null;
  category: string | null;
  filtersApplied: Record<string, unknown>;
  jobs: Job[];
  scannedJobs: number;
  nextCursor: string | null;
  notes: string[];
  moreOnSite: string;
}

export class SearchInputError extends Error {}

const CURSOR_PATTERN = /^p(\d)o(\d{1,2})-([0-9a-f]{8})-([0-9a-f]{8})$/;

export function parseCursor(value: string): Cursor {
  const m = CURSOR_PATTERN.exec(value);
  const page = Number(m?.[1]);
  const offset = Number(m?.[2]);
  if (!m?.[3] || !m[4] || page > MAX_PAGE || offset >= PAGE_SIZE) {
    throw new SearchInputError("Invalid cursor. Use next_cursor from a previous search_jobs result, or leave it out.");
  }
  return { page, offset, search: m[3], chain: m[4] };
}

export function formatCursor(c: Cursor): string {
  return `p${String(c.page)}o${String(c.offset)}-${c.search}-${c.chain}`;
}

// Same query, category and filters give the same key, whatever the order of list values.
export function searchKey(input: SearchInput, query: string | null, category: string | null): string {
  return JSON.stringify([
    query ?? "",
    category ?? "",
    [...(input.seniority ?? [])].sort(),
    (input.countries ?? []).map((c) => c.trim().toLowerCase()).sort(),
    input.region ?? "",
    input.salary_floor_usd === undefined ? input.min_salary_usd ?? null : ["floor", input.salary_floor_usd],
    input.posted_within_days ?? null,
    input.title_must_include === true,
  ]);
}

export function searchHash(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

// The API handles exclusions and phrase order. Only unquoted OR separates title alternatives.
export function titleAlternatives(query: string): string[][] {
  const groups: string[][] = [];
  let words: string[] = [];
  for (const [term] of query.matchAll(/-?"[^"]*"|\S+/g)) {
    if (term.toLowerCase() === "or") {
      if (words.length) groups.push(words);
      words = [];
    } else if (!term.startsWith("-")) {
      words.push(...wordTokens(term));
    }
  }
  if (words.length) groups.push(words);
  return groups;
}

function wordTokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) ?? [];
}

function matchesTitle(title: string, alternatives: string[][]): boolean {
  const tokens = wordTokens(title);
  const words = new Set(tokens);
  return alternatives.some(group => {
    if (!group.every(word => words.has(word))) return false;
    // A go-to-market role alone does not establish a Go programming match.
    if (!group.includes("go") || group.includes("to")) return true;
    return tokens.some((word, i) => word === "go" && !(tokens[i + 1] === "to" && tokens[i + 2] === "market"));
  });
}

interface Filters {
  seniority?: Set<string>;
  countries?: Set<string>;
  region?: Set<string>;
  minSalary?: number;
  salaryFloor?: number;
  postedAfterMs?: number;
  titles?: string[][];
}

interface Counters {
  noSalary: number;
  noLocation: number;
  duplicates: number;
}

type Verdict = "match" | "no_match" | "no_salary" | "no_location";

function buildFilters(input: SearchInput, now: number): Filters {
  const f: Filters = {};
  if (input.seniority?.length) f.seniority = new Set(input.seniority);
  if (input.countries?.length) {
    f.countries = new Set(input.countries.map((c) => c.trim().toLowerCase()).filter((c) => c !== ""));
  }
  if (input.region) f.region = new Set(REGIONS[input.region].map((c) => c.toLowerCase()));
  if (input.min_salary_usd !== undefined && input.salary_floor_usd !== undefined) {
    throw new SearchInputError("Choose salary_floor_usd for a minimum or min_salary_usd for a range that reaches the target.");
  }
  f.minSalary = input.min_salary_usd;
  f.salaryFloor = input.salary_floor_usd;
  if (input.posted_within_days !== undefined) f.postedAfterMs = now - input.posted_within_days * 86_400_000;
  if (input.title_must_include && input.query) {
    const titles = titleAlternatives(input.query);
    if (titles.length) f.titles = titles;
  }
  return f;
}

function judge(job: Job, f: Filters): Verdict {
  if (f.seniority && !(job.seniority && f.seniority.has(job.seniority))) return "no_match";
  if (f.countries || f.region) {
    if (job.countries.length === 0) return "no_location";
    const lower = job.countries.map((c) => c.toLowerCase());
    const { countries, region } = f;
    if (countries && !lower.some((c) => countries.has(c))) return "no_match";
    if (region && !lower.some((c) => region.has(c))) return "no_match";
  }
  const threshold = f.salaryFloor ?? f.minSalary;
  if (threshold !== undefined) {
    const salary = f.salaryFloor === undefined ? salaryForFilter(job) : job.salary?.min ?? null;
    if (salary === null) return "no_salary";
    if (salary < threshold) return "no_match";
    if (f.salaryFloor !== undefined && job.salary?.max != null && job.salary.max < salary) return "no_match";
  }
  if (f.postedAfterMs !== undefined && (job.publishedMs === null || job.publishedMs < f.postedAfterMs)) {
    return "no_match";
  }
  if (f.titles && !matchesTitle(job.title, f.titles)) return "no_match";
  return "match";
}

function filtersApplied(input: SearchInput, category: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (category) out.category = category;
  if (input.seniority?.length) out.seniority = input.seniority;
  if (input.countries?.length) out.countries = input.countries;
  if (input.region) out.region = input.region;
  if (input.min_salary_usd !== undefined) out.min_salary_usd = input.min_salary_usd;
  if (input.salary_floor_usd !== undefined) out.salary_floor_usd = input.salary_floor_usd;
  if (input.posted_within_days !== undefined) out.posted_within_days = input.posted_within_days;
  if (input.title_must_include) out.title_must_include = true;
  return out;
}

function scope(query: string | null, category: string | null): string {
  const name = category ? (categoryByValue(category)?.name ?? category) : null;
  if (query && name) return `jobs in ${name} that match "${query}"`;
  if (query) return `jobs that match "${query}"`;
  if (name) return `${name} jobs`;
  return "jobs";
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export interface SearchDeps {
  client: ApiClient;
  store: JobStore;
  sessions: SearchSessions;
  now: () => number;
}

export async function runSearch(input: SearchInput, deps: SearchDeps): Promise<SearchOutcome> {
  const query = input.query?.trim() ? input.query.trim() : null;
  const category = input.category ? (CATEGORY_INPUT_MAP.get(input.category) ?? null) : null;
  if (input.category && !category) throw new SearchInputError(`Unknown category: ${input.category}. Call list_categories for the values.`);
  const limit = input.limit ?? LIMITS.defaultResults;
  const key = searchKey(input, query, category);
  const hash = searchHash(key);
  const start = input.cursor
    ? parseCursor(input.cursor)
    : { page: 0, offset: 0, search: hash, chain: deps.sessions.newChainId() };
  if (start.search !== hash) {
    throw new SearchInputError(
      "This cursor belongs to a different search. Use it with the same query, category and filters, or leave cursor out to start over.",
    );
  }
  const cursorUsed = input.cursor ?? null;
  const seen = deps.sessions.seenBefore(start.chain, cursorUsed);
  const filters = buildFilters(input, deps.now());
  const budget = new RequestBudget(LIMITS.requestsPerCall);
  const counters: Counters = { noSalary: 0, noLocation: 0, duplicates: 0 };
  const jobs: Job[] = [];

  let page = start.page;
  let offset = start.offset;
  let scanned = page * PAGE_SIZE + offset;
  let nextCursor: Cursor | null = null;
  let reachedEnd = false;
  let reachedCap = false;
  let stoppedBy: ApiError | null = null;

  pages: for (;;) {
    if (page > MAX_PAGE) {
      reachedCap = true;
      break;
    }
    let rows: (Job | null)[];
    try {
      rows = (await deps.client.fetchPage({ query: query ?? undefined, category: category ?? undefined, page }, budget)).rows;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (scanned === start.page * PAGE_SIZE + start.offset) throw err;
      stoppedBy = err;
      nextCursor = { ...start, page, offset };
      break;
    }
    for (const row of rows) if (row) deps.store.add(row);

    for (let i = offset; i < rows.length; i++) {
      scanned = page * PAGE_SIZE + i + 1;
      const job = rows[i];
      if (!job) continue;
      const verdict = judge(job, filters);
      if (verdict === "no_salary") counters.noSalary++;
      if (verdict === "no_location") counters.noLocation++;
      if (verdict !== "match" || seen.ids.has(job.id)) continue;
      const dupKey = duplicateKey(job);
      if (seen.keys.has(dupKey)) {
        counters.duplicates++;
        continue;
      }
      seen.keys.add(dupKey);
      seen.ids.add(job.id);
      jobs.push(job);
      if (jobs.length >= limit) {
        if (i + 1 < rows.length) nextCursor = { ...start, page, offset: i + 1 };
        else if (rows.length < PAGE_SIZE) reachedEnd = true;
        else if (page < MAX_PAGE) nextCursor = { ...start, page: page + 1, offset: 0 };
        else reachedCap = true;
        break pages;
      }
    }
    if (rows.length < PAGE_SIZE) {
      reachedEnd = true;
      break;
    }
    page++;
    offset = 0;
  }

  const next = nextCursor ? formatCursor(nextCursor) : null;
  deps.sessions.record(
    start.chain,
    cursorUsed,
    jobs.map((j) => ({ id: j.id, key: duplicateKey(j) })),
    next,
  );
  const moreOnSite = siteUrl("/jobs", { q: query ?? undefined, category: category ?? undefined });
  const notes: string[] = [];
  const what = scope(query, category);
  if (reachedCap) {
    notes.push("Searched the 500 most recent matches of this query; older jobs cannot be reached here. Narrow the query or search on the site.");
  } else if (reachedEnd && !nextCursor) {
    notes.push(`Searched all ${String(scanned)} ${what}.`);
  } else {
    notes.push(`Searched the ${String(scanned)} most recent ${what}.`);
  }
  if (filters.minSalary !== undefined) {
    notes.push("Pay ranges can start below the target. Use salary_floor_usd to require a listed minimum.");
  }
  if (filters.salaryFloor !== undefined) {
    notes.push(`The listed minimum must be at least $${String(filters.salaryFloor)} USD per year.`);
  }
  if (counters.noSalary) {
    const field = filters.salaryFloor === undefined ? "salary" : "minimum";
    notes.push(`${plural(counters.noSalary, "job", "jobs")} with no listed ${field} left out.`);
  }
  if (counters.noLocation) notes.push(`${plural(counters.noLocation, "job", "jobs")} with no listed location left out.`);
  if (counters.duplicates) notes.push(`${plural(counters.duplicates, "duplicate posting", "duplicate postings")} collapsed.`);
  if (input.posted_within_days === 1) {
    notes.push("The API has no jobs newer than 24 hours, so a 1-day window is usually empty; the newest jobs are on the site.");
  }
  if (stoppedBy) notes.push(`Stopped early: ${stoppedBy.message} Call again with next_cursor to continue.`);

  return {
    query,
    category,
    filtersApplied: filtersApplied(input, category),
    jobs,
    scannedJobs: scanned,
    nextCursor: next,
    notes,
    moreOnSite,
  };
}
