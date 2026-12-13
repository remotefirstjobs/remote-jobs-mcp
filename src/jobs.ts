import { z } from "zod";
import { categoryByValue, SITE_HOST } from "./constants.js";

const salaryField = z.number().nullish();

export const apiJobSchema = z.object({
  id: z.string().min(1),
  url: z.url(),
  company_name: z.string(),
  title: z.string().min(1),
  category: z.string().nullish(),
  seniority: z.string().nullish(),
  description: z.string().nullish(),
  salary_min: salaryField,
  salary_max: salaryField,
  locations: z.array(z.string()).nullish(),
  published_at: z.string().nullish(),
});

export type ApiJob = z.infer<typeof apiJobSchema>;

export interface Salary {
  min: number | null;
  max: number | null;
  currency: "USD";
  period: "year";
}

export interface Job {
  id: string;
  title: string;
  company: string;
  categoryValue: string | null;
  categoryName: string | null;
  seniority: string | null;
  countries: string[];
  salary: Salary | null;
  publishedAt: string | null;
  publishedMs: number | null;
  url: string;
  descriptionHtml: string;
}

export class InvalidJobError extends Error {}

// The API sends 0 for an unknown salary.
function salaryValue(v: number | null | undefined): number | null {
  return typeof v === "number" && v > 0 ? v : null;
}

// published_at has no time zone (Go layout 2006-01-02T15:04:05); read it as UTC.
export function parsePublishedAt(value: string): number | null {
  const hasZone = value.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(value);
  const ms = Date.parse(hasZone ? value : `${value}Z`);
  return Number.isNaN(ms) ? null : ms;
}

export function isSiteUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return u.protocol === "https:" && (u.hostname === SITE_HOST || u.hostname === `www.${SITE_HOST}`);
}

export function toJob(raw: unknown): Job {
  const parsed = apiJobSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidJobError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const j = parsed.data;
  if (!isSiteUrl(j.url)) {
    throw new InvalidJobError("Expected a Remote First Jobs URL.");
  }
  const min = salaryValue(j.salary_min);
  const max = salaryValue(j.salary_max);
  const categoryValue = j.category ? j.category : null;
  return {
    id: j.id,
    title: j.title,
    company: j.company_name,
    categoryValue,
    categoryName: categoryValue ? (categoryByValue(categoryValue)?.name ?? categoryValue) : null,
    seniority: j.seniority ? j.seniority : null,
    countries: (j.locations ?? []).map((c) => c.trim()).filter((c) => c !== ""),
    salary: min === null && max === null ? null : { min, max, currency: "USD", period: "year" },
    publishedAt: j.published_at ?? null,
    publishedMs: j.published_at ? parsePublishedAt(j.published_at) : null,
    url: j.url,
    descriptionHtml: j.description ?? "",
  };
}

export function duplicateKey(job: Job): string {
  const countries = job.countries.map((c) => c.toLowerCase()).sort();
  return JSON.stringify([job.title.trim().toLowerCase(), job.company.trim().toLowerCase(), countries]);
}

// Yearly USD value the salary filter compares: salary_max, or salary_min when max is unknown.
export function salaryForFilter(job: Job): number | null {
  return job.salary?.max ?? job.salary?.min ?? null;
}
