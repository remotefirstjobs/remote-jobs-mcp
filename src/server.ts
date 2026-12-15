import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ApiClient, ApiError } from "./api.js";
import {
  CATEGORIES,
  CATEGORY_INPUTS,
  DELAY_SENTENCE,
  LIMITS,
  REGION_KEYS,
  SENIORITY_VALUES,
  SERVER_INSTRUCTIONS,
  SOURCE_LINE,
  SOURCE_NAME,
  SOURCE_SHORT,
  TOOL_DESCRIPTIONS,
  seniorityTitle,
} from "./constants.js";
import { descriptionText, excerpt } from "./html.js";
import { isSiteUrl, type Job, type Salary } from "./jobs.js";
import { runSearch, SearchInputError, type SearchOutcome } from "./search.js";
import { SearchSessions } from "./sessions.js";
import { JobStore } from "./store.js";
import { siteUrl, withUtm } from "./utm.js";
import { USER_AGENT, VERSION } from "./version.js";

const annotations = (title: string) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

const salarySchema = z
  .object({
    min: z.number().nullable(),
    max: z.number().nullable(),
    currency: z.literal("USD"),
    period: z.literal("year"),
  })
  .nullable();

const jobSchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  category: z.string().nullable(),
  seniority: z.string().nullable(),
  countries: z.array(z.string()),
  salary: salarySchema,
  published_at: z.string().nullable(),
  excerpt: z.string(),
  url: z.string(),
  source: z.literal(SOURCE_NAME),
});

const fullJobSchema = jobSchema.extend({
  description_text: z.string(),
  apply_note: z.string(),
});

const salaryThreshold = z.number().int().min(1_000).max(1_000_000).optional();

const searchInput = {
  query: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('English keywords. Websearch syntax works: "exact phrase", or, -exclude.'),
  category: z.enum(CATEGORY_INPUTS).optional().describe("One category value from list_categories."),
  seniority: z.array(z.enum(SENIORITY_VALUES)).optional().describe("Keep only these seniority levels."),
  countries: z
    .array(z.string().min(1).max(80))
    .max(30)
    .optional()
    .describe('Country names in English, for example "United States" or "Germany".'),
  region: z.enum(REGION_KEYS).optional().describe("Keep only jobs open to a country in this region."),
  min_salary_usd: salaryThreshold.describe(
    "Yearly USD range reaches this amount. Checks the maximum, or the minimum if the maximum is missing.",
  ),
  salary_floor_usd: salaryThreshold.describe(
    'For "at least" or "starting at", require a listed yearly USD minimum at or above this amount. Use instead of min_salary_usd.',
  ),
  posted_within_days: z.number().int().min(1).max(60).optional().describe("Keep only jobs published in the last N days."),
  title_must_include: z
    .boolean()
    .optional()
    .describe("Require all positive words from one OR alternative in the title. Use for specific roles or technologies."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIMITS.maxResults)
    .optional()
    .describe(`Number of jobs to return, ${String(LIMITS.defaultResults)} by default.`),
  cursor: z.string().max(40).optional().describe("next_cursor from a previous search_jobs result, to get more jobs."),
};

const searchOutput = {
  source: z.literal(SOURCE_NAME),
  source_url: z.string(),
  query: z.string().nullable(),
  filters_applied: z.record(z.string(), z.unknown()),
  jobs: z.array(jobSchema),
  returned: z.number().int(),
  scanned_jobs: z.number().int(),
  next_cursor: z.string().nullable(),
  coverage_note: z.string(),
  more_on_site: z.string(),
};

const getJobInput = {
  id: z.string().min(1).max(300).optional().describe("The job id (slug) from search_jobs."),
  url: z.string().min(1).max(2000).optional().describe("The job url from search_jobs."),
};

const getJobOutput = {
  source: z.literal(SOURCE_NAME),
  found: z.boolean(),
  job: fullJobSchema.nullable(),
  message: z.string().nullable(),
  url: z.string().nullable(),
};

const categoriesOutput = {
  source: z.literal(SOURCE_NAME),
  categories: z.array(z.object({ value: z.string(), name: z.string(), url: z.string() })),
};

export type JobObject = z.infer<typeof jobSchema>;

export function jobObject(job: Job): JobObject {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    category: job.categoryName,
    seniority: job.seniority,
    countries: job.countries,
    salary: job.salary,
    published_at: job.publishedAt,
    excerpt: excerpt(job.descriptionHtml, LIMITS.excerptChars),
    url: withUtm(job.url),
    source: SOURCE_NAME,
  };
}

function money(n: number): string {
  if (n < 1000 || n % 100 !== 0) return `$${n.toLocaleString("en-US")}`;
  return `$${String(n / 1000)}k`;
}

export function salaryText(s: Salary | null): string {
  if (!s) return "salary not listed";
  if (s.min !== null && s.max !== null) return s.min === s.max ? money(s.min) : `${money(s.min)}–${money(s.max)}`;
  if (s.min !== null) return `from ${money(s.min)}`;
  if (s.max !== null) return `up to ${money(s.max)}`;
  return "salary not listed";
}

function postedText(job: Job, now: number): string | null {
  if (job.publishedMs === null) return null;
  const days = Math.max(0, Math.floor((now - job.publishedMs) / 86_400_000));
  if (days === 0) return "posted today";
  return days === 1 ? "posted 1 day ago" : `posted ${String(days)} days ago`;
}

export function jobLine(job: Job, now: number): string {
  const parts = [
    job.seniority ? (seniorityTitle(job.seniority) ?? job.seniority) : null,
    job.countries.length ? job.countries.join(", ") : "Location not listed",
    salaryText(job.salary),
    postedText(job, now),
  ].filter((p): p is string => p !== null);
  return `**${job.title}** at ${job.company} (${parts.join(", ")}): ${withUtm(job.url)}`;
}

function searchText(out: SearchOutcome, now: number): string {
  const lines: string[] = [];
  if (out.jobs.length === 0) {
    lines.push(`No jobs matched. Try fewer filters or broader words, or search on the site: ${out.moreOnSite}`);
  } else {
    for (const job of out.jobs) lines.push(`- ${jobLine(job, now)}`);
  }
  lines.push("");
  const notes = out.notes.join(" ");
  lines.push(`${SOURCE_LINE} ${notes}`);
  if (out.nextCursor) lines.push(`More jobs: call search_jobs again with cursor "${out.nextCursor}".`);
  if (out.jobs.length > 0) lines.push(`More on the site: ${out.moreOnSite}`);
  return lines.join("\n");
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

const SITE_JOBS = () => siteUrl("/jobs");

function withSource(message: string, site = `You can also search on the site: ${SITE_JOBS()}`): string {
  return `${message} ${site}\n${SOURCE_SHORT}`;
}

function apiErrorText(err: ApiError): string {
  if (err.kind === "unreachable" || err.kind === "bad_response") {
    return withSource(err.message, `Try again later or search on the site: ${SITE_JOBS()}`);
  }
  return withSource(err.message);
}

export function slugFromUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const segments = u.pathname.split("/").filter((s) => s !== "");
  return segments.at(-1) ?? null;
}

export interface ServerDeps {
  apiBase: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? Date.now;
  const client = new ApiClient({
    baseUrl: deps.apiBase,
    userAgent: USER_AGENT,
    fetch: deps.fetch,
    now,
    sleep: deps.sleep,
    log: deps.log,
  });
  const store = new JobStore(now);
  const sessions = new SearchSessions(now);

  const server = new McpServer(
    { name: "remote-first-jobs", title: "Remote First Jobs", version: VERSION, websiteUrl: "https://remotefirstjobs.com/mcp" },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "search_jobs",
    {
      title: "Search remote jobs",
      description: TOOL_DESCRIPTIONS.search_jobs,
      inputSchema: searchInput,
      outputSchema: searchOutput,
      annotations: annotations("Search remote jobs"),
    },
    async (input) => {
      let out: SearchOutcome;
      try {
        out = await runSearch(input, { client, store, sessions, now });
      } catch (err) {
        if (err instanceof ApiError) return errorResult(apiErrorText(err));
        if (err instanceof SearchInputError) return errorResult(withSource(err.message));
        throw err;
      }
      const structured = {
        source: SOURCE_NAME,
        source_url: siteUrl("/"),
        query: out.query,
        filters_applied: out.filtersApplied,
        jobs: out.jobs.map(jobObject),
        returned: out.jobs.length,
        scanned_jobs: out.scannedJobs,
        next_cursor: out.nextCursor,
        coverage_note: [...out.notes, DELAY_SENTENCE].join(" "),
        more_on_site: out.moreOnSite,
      } satisfies z.infer<z.ZodObject<typeof searchOutput>>;
      return {
        structuredContent: structured,
        content: [{ type: "text", text: searchText(out, now()) }],
      };
    },
  );

  server.registerTool(
    "get_job",
    {
      title: "Get job details",
      description: TOOL_DESCRIPTIONS.get_job,
      inputSchema: getJobInput,
      outputSchema: getJobOutput,
      annotations: annotations("Get job details"),
    },
    ({ id, url }) => {
      if (!id && !url) return errorResult(withSource("Give the job id or url from search_jobs."));
      const path = url && isSiteUrl(url) ? new URL(url).pathname : "";
      const jobUrl = /^\/(?:companies\/[^/]+\/)?jobs\/[^/]+\/?$/.test(path) ? siteUrl(path) : null;
      const slug = id ?? (jobUrl ? slugFromUrl(jobUrl) : null);
      const job = slug ? store.get(slug) : undefined;
      if (!job) {
        const message =
          "This job is not in this session's search results. Run search_jobs first, or open the job page.";
        return {
          structuredContent: { source: SOURCE_NAME, found: false, job: null, message, url: jobUrl },
          content: [
            {
              type: "text",
              text: `${message} ${jobUrl ? `Job page: ${jobUrl}` : `Search on the site: ${SITE_JOBS()}`}\n${SOURCE_SHORT}`,
            },
          ],
        };
      }
      const base = jobObject(job);
      const full = {
        ...base,
        description_text: descriptionText(job.descriptionHtml, LIMITS.descriptionChars),
        apply_note: `Apply on the Remote First Jobs job page: ${base.url}`,
      };
      const text = [
        `# ${job.title} at ${job.company}`,
        jobLine(job, now()),
        "",
        full.description_text,
        "",
        full.apply_note,
        SOURCE_LINE,
      ].join("\n");
      return {
        structuredContent: { source: SOURCE_NAME, found: true, job: full, message: null, url: base.url },
        content: [{ type: "text", text }],
      };
    },
  );

  server.registerTool(
    "list_categories",
    {
      title: "List job categories",
      description: TOOL_DESCRIPTIONS.list_categories,
      outputSchema: categoriesOutput,
      annotations: annotations("List job categories"),
    },
    () => {
      const categories = CATEGORIES.map((c) => ({
        value: c.value,
        name: c.name,
        url: c.value === "all_others" ? siteUrl("/jobs", { category: c.value }) : siteUrl(`/jobs/${c.slug}`),
      }));
      const lines = categories.map((c) => `- ${c.name} (category "${c.value}"): ${c.url}`);
      lines.push("", SOURCE_SHORT);
      return {
        structuredContent: { source: SOURCE_NAME, categories },
        content: [{ type: "text", text: lines.join("\n") }],
      };
    },
  );

  return server;
}
