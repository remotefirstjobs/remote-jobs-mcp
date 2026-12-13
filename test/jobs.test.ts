import { describe, expect, it } from "vitest";
import { duplicateKey, InvalidJobError, parsePublishedAt, salaryForFilter, toJob } from "../src/jobs.js";
import { fixtureJson } from "./helpers.js";

const base = fixtureJson("golang-p0").jobs[0] as Record<string, unknown>;

describe("toJob", () => {
  it("maps the API fields to a job", () => {
    const job = toJob(base);
    expect(job.id).toBe("golang-p0-0");
    expect(job.company).toBe("Acme");
    expect(job.categoryValue).toBe("software_development");
    expect(job.categoryName).toBe("Software Development");
    expect(job.seniority).toBe("middle");
    expect(job.countries).toEqual(["United States"]);
    expect(job.salary).toEqual({ min: 154000, max: 236000, currency: "USD", period: "year" });
    expect(job.publishedAt).toBe("2026-11-13T01:48:19");
    expect(job.publishedMs).toBe(Date.parse("2026-11-13T01:48:19Z"));
  });

  it("treats a 0 salary as not listed", () => {
    expect(toJob({ ...base, salary_min: 0, salary_max: 0 }).salary).toBeNull();
    expect(toJob({ ...base, salary_min: 90000, salary_max: 0 }).salary).toEqual({
      min: 90000,
      max: null,
      currency: "USD",
      period: "year",
    });
  });

  it("drops empty locations", () => {
    expect(toJob({ ...base, locations: [] }).countries).toEqual([]);
    expect(toJob({ ...base, locations: [""] }).countries).toEqual([]);
    expect(toJob({ ...base, locations: null }).countries).toEqual([]);
    expect(toJob({ ...base, locations: ["", "Germany"] }).countries).toEqual(["Germany"]);
  });

  it("rejects rows with a missing field or a URL off the RFJ site", () => {
    const { title: _title, ...noTitle } = base;
    expect(() => toJob(noTitle)).toThrow(InvalidJobError);
    expect(() => toJob({ ...base, url: "https://boards.greenhouse.io/acme/jobs/1" })).toThrow(InvalidJobError);
    expect(() => toJob({ ...base, url: "http://remotefirstjobs.com/jobs/dev-1" })).toThrow(InvalidJobError);
  });
});

describe("parsePublishedAt", () => {
  it("reads the API format as UTC and keeps an explicit zone", () => {
    expect(parsePublishedAt("2026-11-12T11:26:46")).toBe(Date.parse("2026-11-12T11:26:46Z"));
    expect(parsePublishedAt("2026-11-12T11:26:46Z")).toBe(Date.parse("2026-11-12T11:26:46Z"));
    expect(parsePublishedAt("2026-11-12T11:26:46+02:00")).toBe(Date.parse("2026-11-12T09:26:46Z"));
    expect(parsePublishedAt("not a date")).toBeNull();
  });
});

describe("salaryForFilter", () => {
  it("uses salary_max, or salary_min when max is unknown", () => {
    expect(salaryForFilter(toJob({ ...base, salary_min: 100000, salary_max: 150000 }))).toBe(150000);
    expect(salaryForFilter(toJob({ ...base, salary_min: 100000, salary_max: 0 }))).toBe(100000);
    expect(salaryForFilter(toJob({ ...base, salary_min: 0, salary_max: 0 }))).toBeNull();
  });
});

describe("duplicateKey", () => {
  it("matches the same title, company and countries in any order and case", () => {
    const a = toJob({ ...base, id: "a", locations: ["Germany", "Poland"] });
    const b = toJob({ ...base, id: "b", title: String(base.title).toUpperCase(), locations: ["poland", "Germany"] });
    const c = toJob({ ...base, id: "c", locations: ["Germany"] });
    expect(duplicateKey(a)).toBe(duplicateKey(b));
    expect(duplicateKey(a)).not.toBe(duplicateKey(c));
  });
});
