import { describe, expect, it } from "vitest";
import { ApiClient, ApiError } from "../src/api.js";
import { REGIONS } from "../src/constants.js";
import { duplicateKey, toJob } from "../src/jobs.js";
import { parseCursor, runSearch, searchHash, searchKey, SearchInputError, titleAlternatives, type SearchInput } from "../src/search.js";
import { SearchSessions } from "../src/sessions.js";
import { JobStore } from "../src/store.js";
import { USER_AGENT } from "../src/version.js";
import { API_BASE, Clock, fixture, fixtureJson, fixtureResponder, jsonResponse, mockFetch, pageBody, ROUTES, type Responder } from "./helpers.js";

function setup(responder: Responder = fixtureResponder(ROUTES)) {
  const clock = new Clock();
  const { fetch, calls } = mockFetch(responder);
  const client = new ApiClient({ baseUrl: API_BASE, userAgent: USER_AGENT, fetch, now: clock.now, sleep: () => Promise.resolve() });
  const store = new JobStore(clock.now);
  const sessions = new SearchSessions(clock.now);
  const search = (input: SearchInput) => runSearch(input, { client, store, sessions, now: clock.now });
  return { search, calls, store, clock };
}

const golang0 = fixtureJson("golang-p0").jobs.map(toJob);
const golang1 = fixtureJson("golang-p1").jobs.map(toJob);
const golangAll = [...golang0, ...golang1];

describe("runSearch paging", () => {
  it("returns the first limit jobs newest first with a cursor into the same page", async () => {
    const { search, calls } = setup();
    const out = await search({ query: "golang", limit: 5 });
    expect(out.jobs.map((j) => j.id)).toEqual(golang0.slice(0, 5).map((j) => j.id));
    expect(out.nextCursor).toMatch(new RegExp(`^p0o5-${searchHash(searchKey({}, "golang", null))}-[0-9a-f]{8}$`));
    expect(out.scannedJobs).toBe(5);
    expect(calls).toHaveLength(1);
  });

  it("continues from the cursor across a page boundary and never repeats a job", async () => {
    const { search, calls } = setup();
    const keys: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 9; i++) {
      const out = await search({ query: "golang", limit: 25, cursor });
      keys.push(...out.jobs.map(duplicateKey));
      cursor = out.nextCursor ?? undefined;
      if (!cursor) break;
    }
    const unique = new Set(golangAll.map(duplicateKey));
    expect(keys).toHaveLength(new Set(keys).size);
    expect(keys).toHaveLength(unique.size);
    expect(keys.slice(0, 25)).toEqual([...unique].slice(0, 25));
    expect(calls.map((c) => new URL(c.url).searchParams.get("page"))).toEqual([null, "1", "2"]);
  });

  it("starts over when the same search comes without a cursor", async () => {
    const { search } = setup();
    const first = await search({ query: "golang", limit: 5 });
    await search({ query: "golang", limit: 5, cursor: first.nextCursor ?? undefined });
    const again = await search({ query: "golang", limit: 5 });
    expect(again.jobs.map((j) => j.id)).toEqual(first.jobs.map((j) => j.id));
  });

  it("gives the same jobs when the same cursor is used again", async () => {
    const { search } = setup();
    const first = await search({ query: "golang", limit: 25 });
    const cursor = first.nextCursor ?? undefined;
    const a = await search({ query: "golang", limit: 25, cursor });
    const next = await search({ query: "golang", limit: 25, cursor: a.nextCursor ?? undefined });
    const b = await search({ query: "golang", limit: 25, cursor });
    expect(b.jobs.map((j) => j.id)).toEqual(a.jobs.map((j) => j.id));
    expect(b.nextCursor).toBe(a.nextCursor);
    const nextAgain = await search({ query: "golang", limit: 25, cursor: b.nextCursor ?? undefined });
    expect(nextAgain.jobs.map((j) => j.id)).toEqual(next.jobs.map((j) => j.id));
  });

  it("keeps two chains of the same search apart", async () => {
    const { search } = setup();
    const chainA = await search({ query: "golang", limit: 25 });
    const chainB = await search({ query: "golang", limit: 25 });
    expect(chainB.jobs.map((j) => j.id)).toEqual(chainA.jobs.map((j) => j.id));
    expect(chainB.nextCursor).not.toBe(chainA.nextCursor);
    const a2 = await search({ query: "golang", limit: 25, cursor: chainA.nextCursor ?? undefined });
    const b2 = await search({ query: "golang", limit: 25, cursor: chainB.nextCursor ?? undefined });
    expect(b2.jobs.map((j) => j.id)).toEqual(a2.jobs.map((j) => j.id));
    const firstIds = new Set(chainA.jobs.map((j) => j.id));
    expect(a2.jobs.some((j) => firstIds.has(j.id))).toBe(false);
  });

  it("rejects a cursor from a different search", async () => {
    const { search } = setup();
    const first = await search({ query: "golang", seniority: ["senior", "staff"], limit: 5 });
    const cursor = first.nextCursor ?? "";
    await expect(search({ query: "golang", seniority: ["staff", "senior"], limit: 5, cursor })).resolves.toBeDefined();
    await expect(search({ query: "golang", limit: 5, cursor })).rejects.toThrow("This cursor belongs to a different search.");
    await expect(search({ category: "devops", seniority: ["senior", "staff"], cursor })).rejects.toBeInstanceOf(SearchInputError);
  });

  it("stops at the end of the results when a page is short", async () => {
    const short = fixtureJson("devops-p0").jobs.slice(0, 40);
    const { search, calls } = setup(() => jsonResponse(pageBody(short)));
    const out = await search({ category: "devops", limit: 25, posted_within_days: 60, seniority: ["executive"] });
    expect(out.nextCursor).toBeNull();
    expect(out.scannedJobs).toBe(40);
    expect(out.notes).toEqual(["Searched all 40 DevOps jobs."]);
    expect(calls).toHaveLength(1);
  });

  it("reads at most 5 pages and says when the 500 cap is reached", async () => {
    const { search, calls } = setup(() => jsonResponse(fixture("golang-p0")));
    const out = await search({ query: "golang", seniority: ["intern"], limit: 25 });
    expect(calls).toHaveLength(5);
    expect(out.scannedJobs).toBe(500);
    expect(out.nextCursor).toBeNull();
    expect(out.notes[0]).toContain("Searched the 500 most recent matches of this query");
  });

  it("returns what it found and a cursor when a later page fails", async () => {
    const { search } = setup((url) =>
      url.searchParams.get("page") === "1" ? jsonResponse(fixture("error-page5"), 400) : jsonResponse(fixture("golang-p0")),
    );
    const out = await search({ query: "golang", seniority: ["executive"], limit: 25 });
    expect(out.nextCursor).toMatch(/^p1o0-[0-9a-f]{8}-[0-9a-f]{8}$/);
    expect(out.notes.some((n) => n.startsWith("Stopped early: Remote First Jobs rejected the search"))).toBe(true);
  });

  it("throws when the first page fails", async () => {
    const { search } = setup(() => jsonResponse(fixture("error-bad-category"), 400));
    await expect(search({ query: "golang" })).rejects.toBeInstanceOf(ApiError);
  });

  it("rejects a cursor it did not make", async () => {
    const { search, calls } = setup();
    await expect(search({ cursor: "p9o0-00000000-00000000" })).rejects.toBeInstanceOf(SearchInputError);
    await expect(search({ cursor: "p0o5-00000000" })).rejects.toBeInstanceOf(SearchInputError);
    await expect(search({ cursor: "abc" })).rejects.toBeInstanceOf(SearchInputError);
    expect(calls).toHaveLength(0);
    expect(parseCursor("p4o99-0a1b2c3d-11223344")).toEqual({ page: 4, offset: 99, search: "0a1b2c3d", chain: "11223344" });
  });

  it("serves a repeated search from the cache", async () => {
    const { search, calls } = setup();
    await search({ query: "golang", limit: 3 });
    await search({ query: "golang", limit: 3, seniority: ["senior"] });
    expect(calls).toHaveLength(1);
  });

  it("remembers every fetched job for get_job", async () => {
    const { search, store } = setup();
    await search({ query: "golang", limit: 1 });
    expect(store.size).toBe(100);
  });
});

describe("runSearch filters", () => {
  it("keeps only the given seniority levels", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", seniority: ["senior", "staff"], limit: 25 });
    expect(out.jobs.length).toBeGreaterThan(0);
    expect(out.jobs.every((j) => j.seniority === "senior" || j.seniority === "staff")).toBe(true);
    expect(out.filtersApplied).toEqual({ seniority: ["senior", "staff"] });
  });

  it("matches countries case-insensitively and counts jobs with no location", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", countries: ["united states"], limit: 25 });
    expect(out.jobs.length).toBeGreaterThan(0);
    expect(out.jobs.every((j) => j.countries.includes("United States"))).toBe(true);
    expect(out.notes.some((n) => /^\d+ jobs? with no listed location left out\.$/.test(n))).toBe(true);
  });

  it("keeps only jobs open to a country of the region", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", region: "europe", limit: 25 });
    const europe = new Set(REGIONS.europe.map((c) => c.toLowerCase()));
    expect(out.jobs.length).toBeGreaterThan(0);
    expect(out.jobs.every((j) => j.countries.some((c) => europe.has(c.toLowerCase())))).toBe(true);
  });

  it("filters by minimum salary and leaves out jobs with no salary", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", min_salary_usd: 150_000, limit: 25 });
    expect(out.jobs.length).toBeGreaterThan(0);
    expect(out.jobs.every((j) => (j.salary?.max ?? j.salary?.min ?? 0) >= 150_000)).toBe(true);
    expect(out.notes.some((n) => /^\d+ jobs? with no listed salary left out\.$/.test(n))).toBe(true);
  });

  it("uses a known lower bound for a floor and keeps range searches compatible", async () => {
    const salaries = [[130000, 200000], [150000, 180000], [0, 170000], [155000, 0], [0, 0], [150000, 150000]];
    const jobs = fixtureJson("golang-p0").jobs.slice(0, salaries.length).map((job, i) => ({
      ...job, salary_min: salaries[i]?.[0], salary_max: salaries[i]?.[1],
    }));
    const { search, calls } = setup(() => jsonResponse(pageBody(jobs)));
    const range = await search({ min_salary_usd: 150000 });
    expect(range.jobs.map(j => j.id)).toEqual([0, 1, 2, 3, 5].map(i => "golang-p0-" + String(i)));
    const floor = await search({ salary_floor_usd: 150000 });
    expect(floor.jobs.map(j => j.id)).toEqual(["golang-p0-1", "golang-p0-3", "golang-p0-5"]);
    expect(floor.filtersApplied).toEqual({ salary_floor_usd: 150000 });
    expect(floor.notes.join(" ")).toContain("2 jobs with no listed minimum");
    expect(calls).toHaveLength(1);
    expect(calls.map(c => new URL(c.url).search)).toEqual([""]);
  });

  it("binds the salary rule and the amount to the cursor", async () => {
    const { search } = setup();
    const first = await search({ query: "golang", salary_floor_usd: 150000, limit: 1 });
    const cursor = first.nextCursor;
    if (!cursor) throw new Error("Missing next cursor");
    await expect(search({ query: "golang", min_salary_usd: 150000, cursor })).rejects.toThrow(SearchInputError);
    await expect(search({ query: "golang", salary_floor_usd: 151000, cursor })).rejects.toThrow(SearchInputError);
    const next = await search({ query: "golang", salary_floor_usd: 150000, cursor, limit: 1 });
    expect(next.jobs[0]?.id).not.toEqual(first.jobs[0]?.id);
  });

  it("accepts either complete title alternative without matching descriptions", async () => {
    const titles = ["Go Engineer", "Golang Engineer", "Senior Django Developer", "Product Manager", "Go Developer"];
    const jobs = fixtureJson("golang-p0").jobs.slice(0, titles.length).map((job, i) => ({ ...job, title: titles[i] }));
    const { search, calls } = setup(() => jsonResponse(pageBody(jobs)));
    const query = '"go engineer" OR golang engineer -manager';
    const out = await search({ query, title_must_include: true });
    expect(out.jobs.map(j => j.title)).toEqual(titles.slice(0, 2));
    expect(calls.map(c => new URL(c.url).searchParams.get("query"))).toEqual([query]);
    expect((await search({ query })).jobs).toHaveLength(titles.length);
    expect(calls).toHaveLength(1);
  });

  it("distinguishes programming languages from other title terms", async () => {
    const titles = ["Go-to-Market Engineer", "Node.js/Go Engineer", "Golang Engineer", "C Developer", "C++ Engineer", "C# Engineer"];
    const jobs = fixtureJson("golang-p0").jobs.slice(0, titles.length).map((job, i) => ({ ...job, title: titles[i] }));
    const { search } = setup(() => jsonResponse(pageBody(jobs)));
    const strict = async (query: string) => (await search({ query, title_must_include: true })).jobs.map(j => j.title);
    expect(await strict("Go OR Golang")).toEqual(titles.slice(1, 3));
    expect(await strict("go to market")).toEqual([titles[0]]);
    expect(await strict("C++ OR C#")).toEqual(titles.slice(4));
    expect(await strict("C")).toEqual([titles[3]]);
  });

  it("skips a range with a contradictory minimum when a floor is required", async () => {
    const job = { ...fixtureJson("golang-p0").jobs[0], salary_min: 160000, salary_max: 130000 };
    const { search } = setup(() => jsonResponse(pageBody([job])));
    expect((await search({ salary_floor_usd: 150000 })).jobs).toHaveLength(0);
  });

  it("filters by publish date from now", async () => {
    const { search, clock } = setup();
    const out = await search({ query: "golang", posted_within_days: 7, limit: 25 });
    const cutoff = clock.now() - 7 * 86_400_000;
    const expected = golang0.filter((j) => (j.publishedMs ?? 0) >= cutoff);
    expect(out.jobs.length).toBeGreaterThan(0);
    expect(out.jobs.every((j) => (j.publishedMs ?? 0) >= cutoff)).toBe(true);
    expect(out.jobs.length).toBeLessThanOrEqual(expected.length);
  });

  it("explains that a 1-day window is usually empty", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", posted_within_days: 1 });
    expect(out.notes.some((n) => n.startsWith("The API has no jobs newer than 24 hours"))).toBe(true);
  });

  it("checks every plain query word against the title when asked", async () => {
    const { search } = setup();
    const loose = await search({ query: "golang", limit: 25 });
    const strict = await search({ query: "golang", title_must_include: true, limit: 25 });
    expect(loose.jobs.some((j) => !j.title.toLowerCase().includes("golang"))).toBe(true);
    expect(strict.jobs.length).toBeGreaterThan(0);
    expect(strict.jobs.every((j) => j.title.toLowerCase().includes("golang"))).toBe(true);
    expect(strict.filtersApplied).toEqual({ title_must_include: true });
  });

  it("collapses duplicate postings and keeps the newest", async () => {
    const { search } = setup();
    const out = await search({ category: "devops", seniority: ["principal"], limit: 25 });
    const ssg = out.jobs.filter((j) => j.title === "Cloud Engineer");
    expect(ssg.map((j) => j.id)).toEqual(["devops-p0-0"]);
    expect(out.notes.some((n) => /^\d+ duplicate postings? collapsed\.$/.test(n))).toBe(true);
  });

  it("maps category slugs and hr to API values", async () => {
    const { search, calls } = setup();
    await search({ category: "hr" });
    await search({ category: "software-development" });
    expect(calls.map((c) => new URL(c.url).searchParams.get("category"))).toEqual(["human_resources", "software_development"]);
  });

  it("links the same search on the site", async () => {
    const { search } = setup();
    const out = await search({ query: "golang", category: "devops" });
    expect(out.moreOnSite).toBe(
      "https://remotefirstjobs.com/jobs?q=golang&category=devops&utm_source=mcp&utm_medium=ai&utm_campaign=rfj-mcp",
    );
  });
});

describe("titleAlternatives", () => {
  it("keeps quoted words together and ignores excluded terms", () => {
    expect(titleAlternatives('"site reliability" or SRE -manager node.js')).toEqual([["site", "reliability"], ["sre", "node", "js"]]);
    expect(titleAlternatives('Go OR Golang -"go to market"')).toEqual([["go"], ["golang"]]);
    expect(titleAlternatives('"research or development"')).toEqual([["research", "or", "development"]]);
    expect(titleAlternatives('OR -sales OR')).toEqual([]);
  });
});
