import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS, TOOL_DESCRIPTIONS } from "../src/constants.js";
import { createServer, salaryText } from "../src/server.js";
import { API_BASE, Clock, fixture, fixtureJson, fixtureResponder, jsonResponse, mockFetch, ROUTES, siteHostsOnly } from "./helpers.js";

const UTM = "utm_source=mcp&utm_medium=ai&utm_campaign=rfj-mcp";
let client: Client | undefined;

async function connect() {
  const clock = new Clock();
  const { fetch, calls } = mockFetch(fixtureResponder(ROUTES));
  const server = createServer({ apiBase: API_BASE, fetch, now: clock.now, sleep: () => Promise.resolve() });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, calls };
}

afterEach(async () => {
  await client?.close();
  client = undefined;
});

async function call(c: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return (await c.callTool({ name, arguments: args })) as CallToolResult;
}

function text(result: CallToolResult): string {
  const block = result.content[0];
  return block?.type === "text" ? block.text : "";
}

function expectOnlySiteUrls(value: unknown) {
  expect(siteHostsOnly(value)).toEqual([]);
}

it("keeps an amount just below a salary threshold distinct", () => {
  expect(salaryText({ min: 149999, max: 150000, period: "year", currency: "USD" })).toBe("$149,999–$150k");
});

describe("server", () => {
  it("sends its name, title and instructions", async () => {
    const { client: c } = await connect();
    expect(c.getServerVersion()).toMatchObject({ name: "remote-first-jobs", title: "Remote First Jobs" });
    expect(c.getInstructions()).toBe(SERVER_INSTRUCTIONS);
  });

  it("lists three read-only tools with titles, hints and the spec descriptions", async () => {
    const { client: c } = await connect();
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_job", "list_categories", "search_jobs"]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
      expect(tool.annotations?.title).toBeTruthy();
      expect(tool.title).toBe(tool.annotations?.title);
      expect(tool.description).toBe(TOOL_DESCRIPTIONS[tool.name as keyof typeof TOOL_DESCRIPTIONS]);
      expect(tool.outputSchema).toBeDefined();
    }
  });
});

describe("search_jobs", () => {
  it("returns structured jobs and Markdown text with tagged RFJ links and the source", async () => {
    const { client: c } = await connect();
    const result = await call(c, "search_jobs", { query: "golang", limit: 3 });
    expect(result.isError).toBeFalsy();
    const out = result.structuredContent as {
      source: string;
      source_url: string;
      jobs: { url: string; source: string; published_at: string; excerpt: string }[];
      returned: number;
      next_cursor: string | null;
      coverage_note: string;
      more_on_site: string;
    };
    expect(out.source).toBe("Remote First Jobs");
    expect(out.source_url).toBe(`https://remotefirstjobs.com/?${UTM}`);
    expect(out.returned).toBe(3);
    expect(out.next_cursor).toMatch(/^p0o3-[0-9a-f]{8}-[0-9a-f]{8}$/);
    expect(out.coverage_note).toBe(
      'Searched the 3 most recent jobs that match "golang". Jobs appear here 24 hours after they go live on remotefirstjobs.com.',
    );
    for (const job of out.jobs) {
      expect(job.source).toBe("Remote First Jobs");
      expect(job.url.endsWith(`?${UTM}`)).toBe(true);
      expect(job.excerpt.length).toBeLessThanOrEqual(280);
    }
    expect(out.jobs[0]?.published_at).toBe("2026-11-13T01:48:19");
    expectOnlySiteUrls(result);

    const lines = text(result).split("\n");
    expect(lines[0]).toBe(
      `- **Engineer 0** at Acme (Mid-level, United States, $154k–$236k, posted 1 day ago): https://remotefirstjobs.com/companies/acme/jobs/golang-p0-0?${UTM}`,
    );
    expect(text(result)).toContain(
      "Source: Remote First Jobs (remotefirstjobs.com). Jobs appear here 24 hours after they go live on the site.",
    );
    expect(text(result)).toContain(`call search_jobs again with cursor "${out.next_cursor ?? ""}"`);
  });

  it("accepts its own next_cursor through the tool", async () => {
    const { client: c } = await connect();
    const first = await call(c, "search_jobs", { query: "golang", limit: 3 });
    const cursor = (first.structuredContent as { next_cursor: string }).next_cursor;
    const second = await call(c, "search_jobs", { query: "golang", limit: 3, cursor });
    expect(second.isError).toBeFalsy();
    expect((second.structuredContent as { returned: number }).returned).toBe(3);
  });

  it("says when nothing matched and links the site", async () => {
    const { client: c } = await connect();
    const result = await call(c, "search_jobs", { query: "golang", posted_within_days: 1 });
    expect((result.structuredContent as { jobs: unknown[] }).jobs).toEqual([]);
    expect(text(result)).toContain("No jobs matched. Try fewer filters or broader words, or search on the site: https://remotefirstjobs.com/jobs?q=golang&");
  });

  it("rejects an unknown category before any API call", async () => {
    const { client: c, calls } = await connect();
    const result = await call(c, "search_jobs", { category: "engineering" });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("validates the salary floor before fetching and reports it in both outputs", async () => {
    const { client: c, calls } = await connect();
    for (const args of [
      { salary_floor_usd: 999 },
      { salary_floor_usd: 1000001 },
      { salary_floor_usd: 1000.5 },
      { salary_floor_usd: 150000, min_salary_usd: 150000 },
    ]) {
      expect((await call(c, "search_jobs", args)).isError).toBe(true);
    }
    expect(calls).toHaveLength(0);
    const result = await call(c, "search_jobs", { query: "golang", salary_floor_usd: 155000 });
    expect(result.structuredContent).toMatchObject({ returned: 0, filters_applied: { salary_floor_usd: 155000 } });
    expect(text(result)).toContain("listed minimum");
    const legacy = await call(c, "search_jobs", { query: "golang", min_salary_usd: 155000 });
    expect(legacy.structuredContent).toMatchObject({ returned: 10 });
    expect(text(legacy)).toContain("salary_floor_usd");
  });

  it("adds the source and a tagged site link to API errors", async () => {
    const clock = new Clock();
    const { fetch } = mockFetch(() => jsonResponse(fixture("error-bad-category"), 400));
    const server = createServer({ apiBase: API_BASE, fetch, now: clock.now, sleep: () => Promise.resolve() });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const result = await call(client, "search_jobs", { query: "golang" });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      `Remote First Jobs rejected the search: invalid category: bogus You can also search on the site: https://remotefirstjobs.com/jobs?${UTM}\nSource: Remote First Jobs (remotefirstjobs.com).`,
    );
  });

  it("returns input errors as tool errors", async () => {
    const { client: c } = await connect();
    const result = await call(c, "search_jobs", { cursor: "nope" });
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      `Invalid cursor. Use next_cursor from a previous search_jobs result, or leave it out. You can also search on the site: https://remotefirstjobs.com/jobs?${UTM}\nSource: Remote First Jobs (remotefirstjobs.com).`,
    );
    const first = await call(c, "search_jobs", { query: "golang", limit: 1 });
    const cursor = (first.structuredContent as { next_cursor: string }).next_cursor;
    const other = await call(c, "search_jobs", { category: "devops", cursor });
    expect(other.isError).toBe(true);
    expect(text(other)).toMatch(/^This cursor belongs to a different search\..* You can also search on the site: https:\/\/remotefirstjobs\.com\/jobs\?utm_source=mcp&utm_medium=ai&utm_campaign=rfj-mcp\nSource: Remote First Jobs \(remotefirstjobs\.com\)\.$/);
  });

  it("adds the source and a tagged site link when the rate cap is hit", async () => {
    const { client: c } = await connect();
    for (let i = 0; i < 20; i++) await call(c, "search_jobs", { query: `q${String(i)}`, limit: 1 });
    const result = await call(c, "search_jobs", { query: "one more" });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^Too many searches in a minute\. Try again in \d+ seconds\. You can also search on the site: https:\/\/remotefirstjobs\.com\/jobs\?utm_source=mcp&utm_medium=ai&utm_campaign=rfj-mcp\nSource: Remote First Jobs \(remotefirstjobs\.com\)\.$/);
  });
});

describe("get_job", () => {
  it("gives the full description of a job from this session's search", async () => {
    const { client: c, calls } = await connect();
    const search = await call(c, "search_jobs", { query: "golang", limit: 1 });
    const first = (search.structuredContent as { jobs: { id: string; url: string }[] }).jobs[0];
    expect(first).toBeDefined();
    for (const args of [{ id: first?.id }, { url: first?.url }]) {
      const result = await call(c, "get_job", args);
      const out = result.structuredContent as {
        found: boolean;
        job: { description_text: string; apply_note: string; url: string; source: string };
      };
      expect(out.found).toBe(true);
      expect(out.job.source).toBe("Remote First Jobs");
      expect(out.job.description_text.length).toBeGreaterThan(100);
      expect(out.job.apply_note).toBe(`Apply on the Remote First Jobs job page: ${first?.url ?? ""}`);
      expect(text(result)).toContain(out.job.apply_note);
      expectOnlySiteUrls(result);
    }
    expect(calls).toHaveLength(1);
  });

  it("returns no employer URL for any job in the fixtures", async () => {
    const { client: c } = await connect();
    await call(c, "search_jobs", { query: "golang", limit: 25 });
    await call(c, "search_jobs", { category: "devops", limit: 25 });
    const ids = ["golang-p0", "devops-p0"].flatMap((name) => fixtureJson(name).jobs.map((j) => String(j.id)));
    for (const id of ids) {
      const result = await call(c, "get_job", { id });
      expect((result.structuredContent as { found: boolean }).found).toBe(true);
      expectOnlySiteUrls(result);
    }
  });

  it("says when the job is not in this session and does not guess a URL", async () => {
    const { client: c, calls } = await connect();
    const result = await call(c, "get_job", { url: "https://remotefirstjobs.com/jobs/unknown-1" });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      source: "Remote First Jobs",
      found: false,
      job: null,
      message: "This job is not in this session's search results. Run search_jobs first, or open the job page.",
      url: `https://remotefirstjobs.com/jobs/unknown-1?${UTM}`,
    });
    expect(text(result)).toBe(
      `This job is not in this session's search results. Run search_jobs first, or open the job page. Job page: https://remotefirstjobs.com/jobs/unknown-1?${UTM}\nSource: Remote First Jobs (remotefirstjobs.com).`,
    );
    const other = await call(c, "get_job", { url: "https://jobs.lever.co/acme/123" });
    expect(text(other)).toContain(`Search on the site: https://remotefirstjobs.com/jobs?${UTM}`);
    expect((other.structuredContent as { url: string | null }).url).toBeNull();
    const plain = await call(c, "get_job", { url: "http://remotefirstjobs.com/jobs/unknown-1" });
    expect((plain.structuredContent as { url: string | null }).url).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("only returns the job path and standard tracking parameters for an unknown URL", async () => {
    const { client: c } = await connect();
    const result = await call(c, "get_job", {
      url: "https://private-user@remotefirstjobs.com:8443/companies/acme/jobs/foo?ref=private-value#private-anchor",
    });
    expect(result.structuredContent?.url).toBe(`https://remotefirstjobs.com/companies/acme/jobs/foo?${UTM}`);
    expect(JSON.stringify(result)).not.toContain("private-");
    for (const path of ["/account/settings", "//example.com/jobs/foo"]) {
      const other = await call(c, "get_job", { url: `https://remotefirstjobs.com${path}` });
      expect(other.structuredContent?.url).toBeNull();
    }
  });

  it("needs an id or a url", async () => {
    const { client: c } = await connect();
    const result = await call(c, "get_job", {});
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      `Give the job id or url from search_jobs. You can also search on the site: https://remotefirstjobs.com/jobs?${UTM}\nSource: Remote First Jobs (remotefirstjobs.com).`,
    );
  });
});

describe("list_categories", () => {
  it("lists the 16 categories with tagged page links and no API call", async () => {
    const { client: c, calls } = await connect();
    const result = await call(c, "list_categories");
    const { categories } = result.structuredContent as { categories: { value: string; name: string; url: string }[] };
    expect(categories).toHaveLength(16);
    expect(categories[0]).toEqual({
      value: "software_development",
      name: "Software Development",
      url: `https://remotefirstjobs.com/jobs/software-development?${UTM}`,
    });
    expect(categories.find((x) => x.value === "human_resources")?.url).toBe(`https://remotefirstjobs.com/jobs/hr?${UTM}`);
    expect(text(result)).toContain("Source: Remote First Jobs");
    expect(calls).toHaveLength(0);
  });

  it("links All Others to the filtered job list, which has no landing page", async () => {
    const { client: c } = await connect();
    const result = await call(c, "list_categories");
    const { categories } = result.structuredContent as { categories: { value: string; url: string }[] };
    const allOthers = `https://remotefirstjobs.com/jobs?category=all_others&${UTM}`;
    expect(categories.find((x) => x.value === "all_others")?.url).toBe(allOthers);
    expect(text(result)).toContain(`- All Others (category "all_others"): ${allOthers}`);
    expect(categories.find((x) => x.value === "devops")?.url).toBe(`https://remotefirstjobs.com/jobs/devops?${UTM}`);
  });
});
