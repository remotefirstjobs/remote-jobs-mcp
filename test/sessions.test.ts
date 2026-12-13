import { describe, expect, it, vi } from "vitest";
import { LIMITS } from "../src/constants.js";
import { SearchSessions } from "../src/sessions.js";
import { JobStore } from "../src/store.js";
import { toJob } from "../src/jobs.js";
import { Clock, fixtureJson } from "./helpers.js";

const job = (n: number) => ({ id: `job-${String(n)}`, key: `key-${String(n)}` });

describe("SearchSessions", () => {
  it("returns only the jobs handed out before the cursor", () => {
    const sessions = new SearchSessions(new Clock().now);
    sessions.record("c1", null, [job(1), job(2)], "cur-a");
    sessions.record("c1", "cur-a", [job(3)], "cur-b");
    expect([...sessions.seenBefore("c1", "cur-a").ids]).toEqual(["job-1", "job-2"]);
    expect([...sessions.seenBefore("c1", "cur-b").keys]).toEqual(["key-1", "key-2", "key-3"]);
    expect(sessions.seenBefore("c1", null).ids.size).toBe(0);
    expect(sessions.seenBefore("other", "cur-a").ids.size).toBe(0);
  });

  it("keeps later cursors when a cursor is repeated with the same result", () => {
    const sessions = new SearchSessions(new Clock().now);
    sessions.record("c1", null, [job(1)], "cur-a");
    sessions.record("c1", "cur-a", [job(2)], "cur-b");
    sessions.record("c1", "cur-a", [job(2)], "cur-b");
    expect([...sessions.seenBefore("c1", "cur-b").ids]).toEqual(["job-1", "job-2"]);
  });

  it("drops the oldest chain past the limit", () => {
    const sessions = new SearchSessions(new Clock().now);
    for (let i = 0; i <= LIMITS.maxSearchSessions; i++) sessions.record(`c${String(i)}`, null, [job(i)], `cur-${String(i)}`);
    expect(sessions.size).toBe(LIMITS.maxSearchSessions);
    expect(sessions.seenBefore("c0", "cur-0").ids.size).toBe(0);
    expect(sessions.seenBefore("c1", "cur-1").ids.size).toBe(1);
  });

  it("forgets a chain after an hour without use", () => {
    const clock = new Clock();
    const sessions = new SearchSessions(clock.now);
    sessions.record("c1", null, [job(1)], "cur-a");
    clock.advance(LIMITS.storeTtlMs - 1);
    expect(sessions.seenBefore("c1", "cur-a").ids.size).toBe(1);
    clock.advance(1);
    expect(sessions.seenBefore("c1", "cur-a").ids.size).toBe(0);
  });
});

describe("idle cleanup", () => {
  it("releases jobs and cursor history after one hour without a read", () => {
    vi.useFakeTimers();
    try {
      const store = new JobStore();
      const sessions = new SearchSessions();
      store.add(toJob(fixtureJson("golang-p0").jobs[0]));
      sessions.record("c1", null, [job(1)], "next");
      vi.advanceTimersByTime(LIMITS.storeTtlMs - 1);
      expect([store.size, sessions.size]).toEqual([1, 1]);
      vi.advanceTimersByTime(1);
      expect([store.size, sessions.size]).toEqual([0, 0]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires staggered entries without removing a refreshed job or session early", () => {
    vi.useFakeTimers();
    try {
      const store = new JobStore();
      const sessions = new SearchSessions();
      const row = toJob(fixtureJson("golang-p0").jobs[0]);
      for (let i = 0; i < 100; i++) {
        store.add({ ...row, id: String(i) });
        sessions.record(String(i), null, [job(i)], "next");
      }
      expect(vi.getTimerCount()).toBe(2);
      vi.advanceTimersByTime(20_000);
      store.add({ ...row, id: "0" });
      sessions.record("0", null, [job(0)], "next");
      vi.advanceTimersByTime(LIMITS.storeTtlMs - 20_000);
      expect([store.size, sessions.size]).toEqual([1, 1]);
      expect(store.get("0")?.id).toBe("0");
      expect(sessions.seenBefore("0", "next").ids.size).toBe(1);
      vi.advanceTimersByTime(20_000);
      expect([store.size, sessions.size, vi.getTimerCount()]).toEqual([0, 0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
});
