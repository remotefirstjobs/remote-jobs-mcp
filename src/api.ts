import { ExpiringStore } from "./store.js";
import { LIMITS, SEARCH_PATH } from "./constants.js";
import { InvalidJobError, toJob, type Job } from "./jobs.js";

export type ApiErrorKind = "bad_request" | "unreachable" | "rate_cap" | "api_rate_limited" | "bad_response" | "call_budget";

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly waitSeconds?: number,
  ) {
    super(message);
  }
}

export interface PageQuery {
  query?: string | undefined;
  category?: string | undefined;
  page: number;
}

export interface PageResult {
  // Same length and order as the API rows; null where a row could not be read.
  rows: (Job | null)[];
}

interface RawResponse {
  status: number;
  headers: Headers;
  body: string;
}

export class RequestBudget {
  constructor(public remaining: number) {}
}

// A sliding window, so no 60 seconds ever hold more than the limit.
export class RateWindow {
  private readonly sent: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  // Returns 0 when the request may go, else the milliseconds until it may.
  take(now: number): number {
    while (this.sent.length > 0 && now - (this.sent[0] ?? now) >= this.windowMs) this.sent.shift();
    if (this.sent.length < this.limit) {
      this.sent.push(now);
      return 0;
    }
    return (this.sent[0] ?? now) + this.windowMs - now;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  userAgent: string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ApiClient {
  private readonly cache: ExpiringStore<PageResult>;
  private readonly inFlight = new Map<string, Promise<PageResult>>();
  private readonly rate: RateWindow;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (message: string) => void;
  private blockedUntil = 0;
  requestCount = 0;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.cache = new ExpiringStore(LIMITS.cacheTtlMs, LIMITS.cacheMaxPages, this.now);
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ?? (() => undefined);
    this.rate = new RateWindow(LIMITS.requestsPerMinute, 60_000);
  }

  pageUrl(q: PageQuery): string {
    const url = new URL(SEARCH_PATH, this.options.baseUrl);
    if (q.query) url.searchParams.set("query", q.query);
    if (q.category) url.searchParams.set("category", q.category);
    if (q.page > 0) url.searchParams.set("page", String(q.page));
    return url.toString();
  }

  async fetchPage(q: PageQuery, budget: RequestBudget): Promise<PageResult> {
    const url = this.pageUrl(q);
    const cached = this.cache.get(url);
    if (cached) {
      this.log("cache hit");
      return cached;
    }
    if (budget.remaining <= 0) {
      throw new ApiError("call_budget", `Stopped after ${String(LIMITS.requestsPerCall)} requests to Remote First Jobs in this call.`);
    }
    const pending = this.inFlight.get(url);
    if (pending) {
      this.log("joined request in flight");
      return pending;
    }
    const request = this.load(url, budget);
    this.inFlight.set(url, request);
    try {
      return await request;
    } finally {
      this.inFlight.delete(url);
    }
  }

  private async load(url: string, budget: RequestBudget): Promise<PageResult> {
    const waitMs = this.blockedUntil - this.now();
    if (waitMs > 0) {
      throw new ApiError("api_rate_limited", rateLimitedMessage(Math.ceil(waitMs / 1000)), Math.ceil(waitMs / 1000));
    }

    for (let attempt = 1; ; attempt++) {
      const canRetry = attempt === 1;
      let response: RawResponse;
      try {
        response = await this.send(url, budget);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        this.log("request failed");
        if (canRetry && budget.remaining > 0) {
          await this.sleep(LIMITS.retryDelayMs);
          continue;
        }
        throw new ApiError("unreachable", "Remote First Jobs is not reachable right now.");
      }

      if (response.status >= 500) {
        if (canRetry && budget.remaining > 0) {
          await this.sleep(LIMITS.retryDelayMs);
          continue;
        }
        throw new ApiError("unreachable", "Remote First Jobs is not reachable right now.");
      }
      if (response.status === 429) {
        const asked = retryAfterSeconds(response.headers.get("retry-after"), this.now());
        if (asked !== null) {
          const seconds = Math.min(asked, LIMITS.maxRetryAfterSeconds);
          this.blockedUntil = this.now() + seconds * 1000;
          throw new ApiError("api_rate_limited", rateLimitedMessage(seconds), seconds);
        }
        throw new ApiError("bad_request", "Remote First Jobs asked to slow down. Try again later.");
      }
      if (response.status >= 400) {
        throw new ApiError("bad_request", apiErrorMessage(response));
      }

      const result = this.parse(response.body);
      this.cache.set(url, result);
      return result;
    }
  }

  private async send(url: string, budget: RequestBudget): Promise<RawResponse> {
    const wait = this.rate.take(this.now());
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      throw new ApiError("rate_cap", `Too many searches in a minute. Try again in ${String(seconds)} seconds.`, seconds);
    }
    budget.remaining -= 1;
    this.requestCount += 1;
    this.log(`GET request ${String(this.requestCount)}`);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("Request timed out", "TimeoutError"));
    }, LIMITS.requestTimeoutMs);
    try {
      const response = await this.fetchFn(url, {
        headers: { "User-Agent": this.options.userAgent },
        signal: controller.signal,
      });
      const body = await response.text();
      this.log(`HTTP ${String(response.status)}`);
      return { status: response.status, headers: response.headers, body };
    } finally {
      clearTimeout(timer);
    }
  }

  private parse(text: string): PageResult {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError("bad_response", "Remote First Jobs sent a response this server cannot read.");
    }
    const jobs = typeof body === "object" && body !== null ? (body as { jobs?: unknown }).jobs : undefined;
    if (jobs === null && (body as { jobs_count?: unknown }).jobs_count === 0) return { rows: [] };
    if (!Array.isArray(jobs)) {
      throw new ApiError("bad_response", "Remote First Jobs sent a response this server cannot read.");
    }
    const rows = jobs.map((raw: unknown, i) => {
      try {
        return toJob(raw);
      } catch (err) {
        if (!(err instanceof InvalidJobError)) throw err;
        this.log(`skipped row ${String(i)}`);
        return null;
      }
    });
    return { rows };
  }
}

function rateLimitedMessage(seconds: number): string {
  return `Remote First Jobs asked to slow down. Try again in ${String(seconds)} seconds.`;
}

export function retryAfterSeconds(header: string | null, now: number): number | null {
  if (header === null || header.trim() === "") return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Math.max(1, Number(value));
  const at = Date.parse(value);
  if (Number.isNaN(at)) return null;
  return Math.max(1, Math.ceil((at - now) / 1000));
}

function apiErrorMessage(response: RawResponse): string {
  try {
    const body = JSON.parse(response.body) as { message?: unknown };
    if (typeof body.message === "string" && body.message !== "") {
      return `Remote First Jobs rejected the search: ${body.message}`;
    }
  } catch {
    // Not JSON; fall through to the status code.
  }
  return `Remote First Jobs rejected the search (HTTP ${String(response.status)}).`;
}
