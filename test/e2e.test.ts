import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER_AGENT } from "../src/version.js";
import { ROUTES, startFixtureServer } from "./helpers.js";

const root = fileURLToPath(new URL("..", import.meta.url));
let api: Awaited<ReturnType<typeof startFixtureServer>>;
let client: Client;
const stderr: string[] = [];

beforeAll(async () => {
  api = await startFixtureServer(ROUTES);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/index.ts"],
    cwd: root,
    env: { RFJ_API_BASE: api.url },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk.toString()));
  client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(transport);
});

afterAll(async () => {
  await client.close();
  await api.close();
});

describe("stdio server", () => {
  it("answers the three tools against the fixture API", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_job", "list_categories", "search_jobs"]);

    const categories = (await client.callTool({ name: "list_categories", arguments: {} })) as CallToolResult;
    expect((categories.structuredContent as { categories: unknown[] }).categories).toHaveLength(16);

    const search = (await client.callTool({
      name: "search_jobs",
      arguments: { query: "golang", seniority: ["senior"], limit: 3 },
    })) as CallToolResult;
    expect(search.isError).toBeFalsy();
    const jobs = (search.structuredContent as { jobs: { id: string; url: string; seniority: string }[] }).jobs;
    expect(jobs).toHaveLength(3);
    expect(jobs.every((j) => j.seniority === "senior" && j.url.includes("utm_source=mcp"))).toBe(true);

    const job = (await client.callTool({ name: "get_job", arguments: { id: jobs[0]?.id } })) as CallToolResult;
    expect((job.structuredContent as { found: boolean }).found).toBe(true);

    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.userAgent).toBe(USER_AGENT);
    expect(stderr.join("")).toContain("rfj-mcp: GET ");
    expect(stderr.join("")).not.toContain("golang");
  });
});
