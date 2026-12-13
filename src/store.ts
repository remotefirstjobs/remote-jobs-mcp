import { LIMITS } from "./constants.js";
import type { Job } from "./jobs.js";

// Entries have the same lifetime. Reinsert refreshed keys at the end so
// one timer can expire the oldest entries even when the client goes idle.
export class ExpiringStore<T> {
  private readonly entries = new Map<string, { expiresAt: number; value: T }>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly ttlMs: number,
    private readonly capacity: number,
    private readonly now: () => number,
  ) {}

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { expiresAt: this.now() + this.ttlMs, value });
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    if (!this.timer) this.schedule();
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // The event loop may have delayed the timer.
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      if (this.entries.size === 0) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
      return undefined;
    }
    return entry.value;
  }

  private schedule(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      const delay = entry.expiresAt - now;
      if (delay > 0) {
        this.timer = setTimeout(() => {
          this.schedule();
        }, delay);
        this.timer.unref();
        return;
      }
      this.entries.delete(key);
    }
    this.timer = undefined;
  }

  get size(): number {
    return this.entries.size;
  }
}

// Jobs fetched in this session, so get_job can answer without another request.
export class JobStore extends ExpiringStore<Job> {
  constructor(now: () => number = Date.now) {
    super(LIMITS.storeTtlMs, LIMITS.storeMaxJobs, now);
  }

  add(job: Job): void {
    this.set(job.id, job);
  }
}
