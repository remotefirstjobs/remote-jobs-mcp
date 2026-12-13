import { SITE_URL, UTM_PARAMS } from "./constants.js";

export function withUtm(url: string): string {
  const u = new URL(url);
  for (const [key, value] of Object.entries(UTM_PARAMS)) {
    u.searchParams.set(key, value);
  }
  return u.toString();
}

export function siteUrl(path: string, params: Record<string, string | undefined> = {}): string {
  const u = new URL(path, SITE_URL);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) u.searchParams.set(key, value);
  }
  return withUtm(u.toString());
}
