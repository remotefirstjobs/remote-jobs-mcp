import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// Exercise full pages and page boundaries without redistributing real job postings.
export function fixture(name: string): string {
  if (name === "golang-p0" || name === "golang-p1" || name === "devops-p0") {
    const page = name === "golang-p1" ? 1 : 0;
    const devops = name === "devops-p0";
    const jobs = Array.from({ length: 100 }, (_, i) => {
      const n = page * 100 + i;
      const duplicate = devops && i < 2;
      const id = name + "-" + String(i);
      return {
        id,
        url: "https://remotefirstjobs.com/companies/acme/jobs/" + id,
        company_name: "Acme",
        title: duplicate ? "Cloud Engineer" : (n % 2 ? "Golang Engineer " : "Engineer ") + String(n),
        category: devops ? "devops" : "software_development",
        seniority: duplicate ? "principal" : i % 3 ? "senior" : "middle",
        locations: duplicate || i % 3 === 0 ? ["United States"] : i % 3 === 1 ? ["Germany"] : [],
        salary_min: i % 2 ? 0 : 154000,
        salary_max: i % 2 ? 0 : 236000,
        published_at: new Date(Date.parse("2026-11-13T01:48:19Z") - n * 3600000).toISOString().slice(0, 19),
        description: "<p>Build and maintain the Golang service responsible for handling order updates and coordinating distributed teams. Apply at https://jobs.example.com/apply</p>",
      };
    });
    return pageBody(jobs, page);
  }
  return readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8");
}

export function fixtureJson(name: string): { jobs: Record<string, unknown>[] } {
  return JSON.parse(fixture(name)) as { jobs: Record<string, unknown>[] };
}

export const NOW = Date.parse("2026-11-14T12:00:00Z");
export const API_BASE = "https://api.test";

export interface RecordedCall {
  url: string;
  userAgent: string | null;
}

export type Responder = (url: URL) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function pageBody(jobs: unknown[], page = 0): string {
  return JSON.stringify({ page, jobs_count: jobs.length, jobs: jobs.length ? jobs : null });
}

// Serves a fixture by query, category and page; unknown pages return no jobs.
export function fixtureResponder(routes: Record<string, string>): Responder {
  return (url) => {
    const key = routeKey(url);
    const name = routes[key];
    return name ? jsonResponse(fixture(name)) : jsonResponse(pageBody([], Number(url.searchParams.get("page") ?? 0)));
  };
}

export function routeKey(url: URL): string {
  const q = url.searchParams.get("query") ?? "";
  const c = url.searchParams.get("category") ?? "";
  const p = url.searchParams.get("page") ?? "0";
  return `${q}|${c}|${p}`;
}

export const ROUTES: Record<string, string> = {
  "golang||0": "golang-p0",
  "golang||1": "golang-p1",
  "|devops|0": "devops-p0",
};

export function mockFetch(responder: Responder): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const headers = new Headers(init?.headers);
    calls.push({ url: url.toString(), userAgent: headers.get("user-agent") });
    return responder(url);
  };
  return { fetch: fn, calls };
}

export class Clock {
  constructor(public t = NOW) {}
  now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

export async function startFixtureServer(routes: Record<string, string>): Promise<{
  url: string;
  calls: RecordedCall[];
  close: () => Promise<void>;
}> {
  const calls: RecordedCall[] = [];
  const responder = fixtureResponder(routes);
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.local");
    calls.push({ url: url.toString(), userAgent: req.headers["user-agent"] ?? null });
    void Promise.resolve(responder(url)).then(async (response) => {
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(await response.text());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    calls,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

export function urlsIn(text: string): string[] {
  return [...text.matchAll(/(?:https?:\/\/|www\.)[^\s)"\\]+/gi)].map((m) =>
    m[0].toLowerCase().startsWith("www.") ? `https://${m[0]}` : m[0],
  );
}

export function siteHostsOnly(value: unknown): string[] {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return urlsIn(text).filter((url) => !URL.canParse(url) || new URL(url).hostname !== "remotefirstjobs.com");
}
