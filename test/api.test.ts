import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, RequestBudget } from "../src/api.js";
import { USER_AGENT } from "../src/version.js";
import { API_BASE, Clock, fixture, fixtureResponder, jsonResponse, mockFetch, pageBody, ROUTES, type Responder } from "./helpers.js";

function setup(responder: Responder) {
  const clock = new Clock();
  const sleeps: number[] = [];
  const logs: string[] = [];
  const { fetch, calls } = mockFetch(responder);
  const client = new ApiClient({
    baseUrl: API_BASE,
    userAgent: USER_AGENT,
    fetch,
    now: clock.now,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    log: (m) => logs.push(m),
  });
  return { client, clock, calls, sleeps, logs };
}

const budget = () => new RequestBudget(5);

async function apiError(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error("expected an ApiError");
}

describe("ApiClient", () => {
  it("answers from the cache within 10 minutes and refetches after", async () => {
    const { client, calls, clock } = setup(fixtureResponder(ROUTES));
    await client.fetchPage({ query: "golang", page: 0 }, budget());
    clock.advance(9 * 60_000);
    await client.fetchPage({ query: "golang", page: 0 }, budget());
    expect(calls).toHaveLength(1);
    clock.advance(60_000);
    await client.fetchPage({ query: "golang", page: 0 }, budget());
    expect(calls).toHaveLength(2);
  });

  it("sends one request when the same page is asked for twice at once", async () => {
    const { client, calls } = setup(fixtureResponder(ROUTES));
    const [a, b] = await Promise.all([
      client.fetchPage({ query: "golang", page: 0 }, budget()),
      client.fetchPage({ query: "golang", page: 0 }, budget()),
    ]);
    expect(a).toBe(b);
    expect(calls).toHaveLength(1);
  });

  it("checks the call budget before joining or starting a request", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client, calls } = setup(async () => {
      await gate;
      return jsonResponse(pageBody([]));
    });
    const first = client.fetchPage({ query: "slow", page: 0 }, budget());
    const joined = await apiError(client.fetchPage({ query: "slow", page: 0 }, new RequestBudget(0)));
    expect(joined.kind).toBe("call_budget");
    const fresh = await apiError(client.fetchPage({ query: "other", page: 0 }, new RequestBudget(0)));
    expect(fresh.kind).toBe("call_budget");
    release();
    await first;
    await client.fetchPage({ query: "other", page: 0 }, budget());
    expect(calls.map((c) => new URL(c.url).searchParams.get("query"))).toEqual(["slow", "other"]);
  });

  it("refuses the 21st request in a minute and recovers as the minute passes", async () => {
    const { client, calls, clock } = setup(() => jsonResponse(pageBody([])));
    for (let i = 0; i < 20; i++) {
      await client.fetchPage({ query: `q${String(i)}`, page: 0 }, budget());
      clock.advance(2_000);
    }
    const err = await apiError(client.fetchPage({ query: "q20", page: 0 }, budget()));
    expect(err.kind).toBe("rate_cap");
    expect(err.message).toBe("Too many searches in a minute. Try again in 20 seconds.");
    expect(calls).toHaveLength(20);
    await client.fetchPage({ query: "q0", page: 0 }, budget());
    clock.advance(20_000);
    await client.fetchPage({ query: "q20", page: 0 }, budget());
    expect(calls).toHaveLength(21);
  });

  it("retries once after 1 second on a 503", async () => {
    let n = 0;
    const { client, calls, sleeps } = setup(() => (n++ === 0 ? jsonResponse("down", 503) : jsonResponse(fixture("golang-p0"))));
    const page = await client.fetchPage({ query: "golang", page: 0 }, budget());
    expect(page.rows).toHaveLength(100);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
  });

  it("aborts a request after 10 seconds and retries it once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const signals: AbortSignal[] = [];
      const hang = (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) throw new Error("no signal passed to fetch");
          signals.push(signal);
          signal.addEventListener("abort", () => {
            reject(signal.reason as Error);
          });
        });
      const client = new ApiClient({ baseUrl: API_BASE, userAgent: USER_AGENT, fetch: hang, sleep: () => Promise.resolve() });
      const result = apiError(client.fetchPage({ page: 0 }, budget()));
      await vi.advanceTimersByTimeAsync(9_999);
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signals[0]?.aborted).toBe(true);
      expect((signals[0]?.reason as DOMException).name).toBe("TimeoutError");
      expect(signals).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await result).kind).toBe("unreachable");
      expect(signals[1]?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry a 400 and passes the API message on", async () => {
    const { client, calls } = setup(() => jsonResponse(fixture("error-page5"), 400));
    const err = await apiError(client.fetchPage({ page: 4 }, budget()));
    expect(err.kind).toBe("bad_request");
    expect(err.message).toBe("Remote First Jobs rejected the search: page must be between 0 and 4");
    expect(calls).toHaveLength(1);
  });

  it("waits out a 429 Retry-After without calling the API again", async () => {
    const { client, calls, clock } = setup((url) =>
      url.searchParams.get("query") === "slow" ? jsonResponse("{}", 429, { "retry-after": "30" }) : jsonResponse(pageBody([])),
    );
    const first = await apiError(client.fetchPage({ query: "slow", page: 0 }, budget()));
    expect(first.kind).toBe("api_rate_limited");
    expect(first.message).toBe("Remote First Jobs asked to slow down. Try again in 30 seconds.");
    const second = await apiError(client.fetchPage({ query: "other", page: 0 }, budget()));
    expect(second.waitSeconds).toBe(30);
    expect(calls).toHaveLength(1);
    clock.advance(10_000);
    const blocked = await apiError(client.fetchPage({ query: "other", page: 0 }, budget()));
    expect(blocked.waitSeconds).toBe(20);
    clock.advance(20_000);
    await client.fetchPage({ query: "other", page: 0 }, budget());
    expect(calls).toHaveLength(2);
  });

  it("waits at most an hour whatever Retry-After asks", async () => {
    const { client, calls, clock } = setup((url) =>
      url.searchParams.get("query") === "slow" ? jsonResponse("{}", 429, { "retry-after": "86400" }) : jsonResponse(pageBody([])),
    );
    const err = await apiError(client.fetchPage({ query: "slow", page: 0 }, budget()));
    expect(err.waitSeconds).toBe(3600);
    expect(err.message).toBe("Remote First Jobs asked to slow down. Try again in 3600 seconds.");
    clock.advance(3_600_000);
    await client.fetchPage({ query: "other", page: 0 }, budget());
    expect(calls).toHaveLength(2);
  });

  it("returns an empty page when the API reports zero matches with a null list", async () => {
    const { client } = setup(() => jsonResponse({ jobs_count: 0, jobs: null }));
    expect((await client.fetchPage({ page: 0 }, budget())).rows).toEqual([]);
  });

  it("fails when the response has no jobs list", async () => {
    const { client } = setup(() => jsonResponse({ page: 0 }));
    expect((await apiError(client.fetchPage({ page: 0 }, budget()))).kind).toBe("bad_response");
  });

  it("skips a malformed row, logs it and keeps the rest in place", async () => {
    const rows = JSON.parse(fixture("golang-p0")) as { jobs: Record<string, unknown>[] };
    const jobs = rows.jobs.slice(0, 3);
    const { title: _title, ...broken } = jobs[1] ?? {};
    const { client, logs } = setup(() => jsonResponse(pageBody([jobs[0], broken, jobs[2]])));
    const page = await client.fetchPage({ page: 0 }, budget());
    expect(page.rows.map((r) => r?.id ?? null)).toEqual([jobs[0]?.id, null, jobs[2]?.id]);
    expect(logs.some((l) => l.startsWith("skipped row 1"))).toBe(true);
  });

  it("stops when the call's request budget is used up", async () => {
    const { client, calls } = setup(() => jsonResponse("down", 503));
    const b = new RequestBudget(1);
    const err = await apiError(client.fetchPage({ page: 0 }, b));
    expect(err.kind).toBe("unreachable");
    expect(calls).toHaveLength(1);
    expect((await apiError(client.fetchPage({ page: 1 }, b))).kind).toBe("call_budget");
  });
});

it("releases idle search URLs and pages at ten minutes without another lookup", async () => {
  vi.useFakeTimers();
  try {
    const { fetch } = mockFetch(fixtureResponder(ROUTES));
    const client = new ApiClient({ baseUrl: API_BASE, userAgent: USER_AGENT, fetch });
    await client.fetchPage({ query: "golang", page: 0 }, budget());
    vi.advanceTimersByTime(600_000 - 1);
    expect(client["cache"].size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(client["cache"].size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
