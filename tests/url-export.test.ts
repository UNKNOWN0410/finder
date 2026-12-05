import { describe, expect, it } from "vitest";
import { cacheKey, normalizeUrl, shortExcerpt, truncate } from "@/lib/url";
import { collectionToMarkdown, collectionToPdfLines, wrapForPdf, type ExportCollection } from "@/lib/export";

describe("URL normalisation", () => {
  it("lowercases hosts, drops tracking, sorts params and removes fragments", () => {
    expect(normalizeUrl("HTTPS://Example.com:443/a/?utm_source=x&b=2&a=1#frag")).toBe(
      "https://example.com/a?a=1&b=2",
    );
    expect(normalizeUrl("http://example.com:80/path/?gclid=1&fbclid=2")).toBe("http://example.com/path");
  });

  it("rejects non-HTTP schemes and malformed URLs", () => {
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("not a url")).toBeNull();
  });

  it("keeps genuinely meaningful query parameters", () => {
    expect(normalizeUrl("https://example.com/search?q=climate&page=2")).toBe(
      "https://example.com/search?page=2&q=climate",
    );
  });

  it("makes cache keys deterministic", () => {
    expect(cacheKey({ query: "q", lenses: ["info"] })).toBe(cacheKey({ query: "q", lenses: ["info"] }));
    expect(cacheKey({ query: "q" })).not.toBe(cacheKey({ query: "r" }));
  });

  it("never presents more than fourteen words as a quote", () => {
    const text = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen";
    const excerpt = shortExcerpt(text);
    expect(excerpt.split(/\s+/)).toHaveLength(14);
    expect(excerpt.endsWith("fourteen…")).toBe(true);
    expect(shortExcerpt("short text")).toBe("short text");
  });

  it("truncates with an ellipsis", () => {
    expect(truncate("abcdef", 3)).toBe("abc…");
    expect(truncate("abc", 3)).toBe("abc");
  });
});

const COLLECTION: ExportCollection = {
  name: "Research [draft]",
  createdAt: "2026-01-02T03:04:05.000Z",
  items: [
    {
      url: "https://www.nist.gov/example",
      title: "A [bracket] title",
      lens: "info",
      trustScore: 76.4,
      publishedAt: null,
      notes: "Check the *emphasis* manually",
    },
  ],
};

describe("collection export", () => {
  it("writes Markdown with linked sources and honest unknown dates", () => {
    const markdown = collectionToMarkdown(COLLECTION, new Date("2026-02-03T00:00:00Z"));
    expect(markdown).toContain("# Research \\[draft\\]");
    expect(markdown).toContain("## 1. A \\[bracket\\] title");
    expect(markdown).toContain("https://www.nist.gov/example");
    expect(markdown).toContain("Trust score: 76.4/100");
    expect(markdown).toContain("Published: unknown");
    expect(markdown).toContain("Exported from Finder on 2026-02-03");
    expect(markdown).not.toContain("[bracket]");
  });

  it("builds PDF lines that preserve links, scores and dates", () => {
    const lines = collectionToPdfLines(COLLECTION, new Date("2026-02-03T00:00:00Z"));
    const text = lines.map((line) => line.text).join("\n");
    expect(text).toContain("Research [draft]");
    expect(text).toContain("https://www.nist.gov/example");
    expect(text).toContain("published unknown");
    expect(lines[0].size).toBe(20);
  });

  it("wraps long lines to the column budget", () => {
    const lines = wrapForPdf("word ".repeat(80), 40);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 40)).toBe(true);
    expect(wrapForPdf("")).toEqual([""]);
  });
});
