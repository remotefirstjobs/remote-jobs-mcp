import { describe, expect, it } from "vitest";
import { descriptionText, excerpt, htmlToText, SHORTENED_SUFFIX } from "../src/html.js";

describe("htmlToText", () => {
  it("keeps paragraphs and bullet points", () => {
    const text = htmlToText("<h3>About</h3><p>We build <strong>tools</strong>.</p><ul><li>Go</li><li>Postgres</li></ul>");
    expect(text).toBe("About\n\nWe build tools.\n\n- Go\n- Postgres");
  });

  it("drops images and link targets", () => {
    expect(htmlToText('<p>See <a href="https://ats.example/apply">here</a><img src="x.png"></p>')).toBe("See here");
  });
});

describe("descriptionText", () => {
  it("caps the text at the limit with a pointer to the job page", () => {
    const html = `<p>${"word ".repeat(5000)}</p>`;
    const text = descriptionText(html, 12_000);
    expect(text.length).toBeLessThanOrEqual(12_000);
    expect(text.endsWith(SHORTENED_SUFFIX)).toBe(true);
  });

  it("leaves short text alone", () => {
    expect(descriptionText("<p>Short.</p>", 12_000)).toBe("Short.");
  });
});

describe("excerpt", () => {
  it("is one line of at most 280 characters", () => {
    const text = excerpt(`<p>${"alpha ".repeat(100)}</p><ul><li>beta</li></ul>`, 280);
    expect(text.length).toBeLessThanOrEqual(280);
    expect(text).not.toContain("\n");
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("employer URLs", () => {
  it("removes employer links across HTML tags and in mixed case", () => {
    const html = "<p>Apply https<b>://jobs.</b>example.<i>com/acme</i> Jobs.Example.COM/apply www.example.com</p>";
    expect(htmlToText(html)).toBe("Apply");
    expect(excerpt(html, 280)).toBe("Apply");
  });
});
