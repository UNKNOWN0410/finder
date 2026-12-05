import { describe, expect, it } from "vitest";
import { isPathAllowed, parseRobots, ruleMatches } from "@/lib/fetch/robots";

describe("robots rules", () => {
  it("matches prefix and wildcard patterns", () => {
    expect(ruleMatches("/private", "/private/page")).toBe(true);
    expect(ruleMatches("/private", "/public/private")).toBe(false);
    expect(ruleMatches("/*.pdf$", "/docs/report.pdf")).toBe(true);
    expect(ruleMatches("/*.pdf$", "/docs/report.pdf?download=1")).toBe(false);
  });

  it("uses longest match and lets Allow win ties", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/public\n");
    expect(isPathAllowed(rules, "/private")).toBe(false);
    expect(isPathAllowed(rules, "/private/public")).toBe(true);
    expect(isPathAllowed(rules, "/public")).toBe(true);
  });

  it("prefers a specific user-agent group over the wildcard", () => {
    const text = [
      "User-agent: *",
      "Disallow: /",
      "",
      "User-agent: FinderBot",
      "Disallow: /finder-only",
      "Crawl-delay: 2",
    ].join("\n");
    const rules = parseRobots(text, "FinderBot");
    expect(rules.source).toBe("robots");
    expect(rules.disallow).toEqual(["/finder-only"]);
    expect(rules.crawlDelay).toBe(2);
    expect(isPathAllowed(rules, "/archive")).toBe(true);
    expect(isPathAllowed(rules, "/finder-only/page")).toBe(false);
  });

  it("matches a user agent token case-insensitively", () => {
    const rules = parseRobots("User-agent: finderbot\nDisallow: /secret\n", "FinderBot/1.0 (+https://example.com)");
    expect(isPathAllowed(rules, "/secret")).toBe(false);
  });

  it("treats a missing or empty robots file as allow-all", () => {
    const none = parseRobots("");
    expect(none.source).toBe("none");
    expect(isPathAllowed(none, "/anything")).toBe(true);
  });

  it("ignores comments and malformed lines", () => {
    const rules = parseRobots("# comment\nnot a directive\nUser-agent: *\nDisallow: /x # inline\n");
    expect(rules.disallow).toEqual(["/x"]);
  });
});
