import { convert, type HtmlToTextOptions } from "html-to-text";

const URL_PREFIXES = ["http://", "https://", "www."];

const HOST_LABEL = /^[a-z0-9-]+$/;

// Top-level domains that employer links use; file extensions such as js, ts or py are not on it.
const TOP_LEVEL_DOMAINS = new Set([
  "com", "net", "org", "io", "co", "ai", "dev", "app", "jobs", "careers", "career", "work", "team",
  "tech", "info", "biz", "xyz", "me", "cloud", "site", "page", "global", "company", "agency",
  "studio", "digital", "software", "systems", "health", "eu", "us", "uk", "ca", "au", "nz", "de",
  "fr", "es", "it", "nl", "be", "ch", "at", "se", "no", "dk", "fi", "is", "ie", "pl", "cz", "sk",
  "hu", "ro", "bg", "gr", "pt", "ua", "lt", "lv", "ee", "in", "jp", "cn", "hk", "sg", "kr", "tw",
  "my", "ph", "id", "vn", "th", "il", "ae", "sa", "tr", "za", "ng", "ke", "eg", "br", "mx", "ar",
  "cl", "pe", "uy", "gg", "ly", "so", "to", "gl", "ws",
]);

// A lower-case host name with a known top-level domain, then "/" and a path, as in "jobs.lever.co/acme".
function isHostPath(word: string): boolean {
  const slash = word.indexOf("/");
  if (slash < 0 || slash === word.length - 1) return false;
  const labels = word.slice(0, slash).split(".");
  return labels.length >= 2 && labels.every((l) => HOST_LABEL.test(l)) && TOP_LEVEL_DOMAINS.has(labels.at(-1) ?? "");
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

// Where a URL starts in a word: a scheme or www after a non-letter, or a host-and-path after leading punctuation.
function urlStart(word: string): number {
  const lower = word.toLowerCase();
  let start = -1;
  for (const prefix of URL_PREFIXES) {
    let i = lower.indexOf(prefix);
    while (i > 0 && LETTER_OR_DIGIT.test(lower.charAt(i - 1))) i = lower.indexOf(prefix, i + 1);
    if (i >= 0 && (start < 0 || i < start)) start = i;
  }
  if (start >= 0) return start;
  const lead = word.length - word.replace(/^[^\p{L}\p{N}]+/u, "").length;
  return isHostPath(lower.slice(lead)) ? lead : -1;
}

const TRAILING_PUNCTUATION = /[.,;:!?)»"]+$/u;

// The text before a URL in a word and the punctuation after it; null when the word holds no URL.
function splitUrl(word: string): { head: string; tail: string } | null {
  const start = urlStart(word);
  if (start < 0) return null;
  let head = word.slice(0, start);
  let tail = TRAILING_PUNCTUATION.exec(word.slice(start))?.[0] ?? "";
  if (head.endsWith("(") && tail.startsWith(")")) {
    head = head.slice(0, -1);
    tail = tail.slice(1);
  }
  return { head, tail };
}

// Zero-width and soft-hyphen characters could hide a URL, as in "https\u200b://".
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;

const SPACES =
  " \t\r\n\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";

const SPACE_RUN = new RegExp(`([${SPACES}]+)`, "u");

const isInlineSpace = (separator: string | undefined): separator is string =>
  separator !== undefined && !separator.includes("\n");

// Separators stay, so line breaks in <pre> survive; left-over punctuation joins the word before it.
export function stripUrls(text: string): string {
  const parts = text.replace(INVISIBLE, "").split(SPACE_RUN);
  for (let i = 0; i < parts.length; i += 2) {
    const split = splitUrl(parts[i] ?? "");
    if (!split) continue;
    parts[i] = split.head + split.tail;
    if (split.head !== "") continue;
    if (isInlineSpace(parts[i - 1])) parts[i - 1] = "";
    else if (split.tail === "" && isInlineSpace(parts[i + 1])) parts[i + 1] = "";
  }
  return parts.join("");
}

const heading = { format: "heading", options: { uppercase: false } };

const OPTIONS: HtmlToTextOptions = {
  wordwrap: false,
  // No-break and other Unicode spaces also split words, so a URL after one is still a word of its own.
  whitespaceCharacters: SPACES,
  selectors: [
    { selector: "a", options: { ignoreHref: true } },
    { selector: "img", format: "skip" },
    { selector: "h1", ...heading },
    { selector: "h2", ...heading },
    { selector: "h3", ...heading },
    { selector: "h4", ...heading },
    { selector: "h5", ...heading },
    { selector: "h6", ...heading },
    { selector: "ul", options: { itemPrefix: "- " } },
    { selector: "table", format: "dataTable", options: { uppercaseHeaderCells: false } },
  ],
};

export const SHORTENED_SUFFIX = "… (shortened, read the rest on the job page)";

export function htmlToText(html: string): string {
  // Inline tags can split a single link across several text nodes.
  return stripUrls(convert(html, OPTIONS)).trim();
}

export function descriptionText(html: string, maxChars: number): string {
  const text = htmlToText(html);
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars - SHORTENED_SUFFIX.length).trimEnd() + SHORTENED_SUFFIX;
}

export function excerpt(html: string, maxChars: number): string {
  const flat = htmlToText(html).split(/\s+/).filter(Boolean).join(" ");
  if (flat.length <= maxChars) return flat;
  return flat.slice(0, maxChars - 1).trimEnd() + "…";
}
