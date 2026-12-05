import { describe, expect, it } from "vitest";
import {
  applyDataTypeFilter,
  clusterSources,
  detectDataType,
  freshnessScore,
  getRegistrableDomain,
  normalizeWeights,
  rankSources,
  scoreSource,
  spamScore,
  tierForHost,
} from "@/lib/trust";
import { DEFAULT_WEIGHTS, type RawSource } from "@/lib/types";

const NOW = new Date("2026-01-01T00:00:00.000Z");

function source(partial: Partial<RawSource> & { url: string }): RawSource {
  return {
    id: "",
    title: "Untitled",
    snippet: "",
    sourceName: undefined,
    publishedAt: null,
    dateConfidence: "unknown",
    lens: "info",
    retrievedAt: NOW.toISOString(),
    dataType: "web",
    location: null,
    fetched: false,
    ...partial,
  };
}

describe("domain tiers", () => {
  it("classifies institutional, established, blog, social and shortener domains", () => {
    expect(tierForHost("www.nist.gov").value).toBe(1);
    expect(tierForHost("arxiv.org").value).toBe(0.82);
    expect(tierForHost("docs.github.com").value).toBe(0.82);
    expect(tierForHost("medium.com").value).toBe(0.55);
    expect(tierForHost("old.reddit.com").value).toBe(0.25);
    expect(tierForHost("bit.ly").value).toBe(0.15);
    expect(tierForHost("some-unknown-host.example").value).toBe(0.5);
    expect(tierForHost("csail.mit.edu").value).toBe(0.82);
  });

  it("approximates registrable domains including two-level suffixes", () => {
    expect(getRegistrableDomain("news.bbc.co.uk")).toBe("bbc.co.uk");
    expect(getRegistrableDomain("www.example.com")).toBe("example.com");
    expect(getRegistrableDomain("localhost")).toBe("localhost");
  });
});

describe("freshness", () => {
  it("uses a per-lens half-life", () => {
    expect(freshnessScore("2026-01-01T00:00:00Z", "info", NOW).value).toBe(1);
    expect(freshnessScore("2025-01-01T00:00:00Z", "info", NOW).value).toBeCloseTo(0.5, 5);
    expect(freshnessScore("2025-12-27T00:00:00Z", "news", NOW).value).toBeCloseTo(0.5, 5);
    expect(freshnessScore("2025-01-01T00:00:00Z", "stocks", NOW).value).toBeLessThan(0.001);
  });

  it("never invents freshness for unknown or unparseable dates", () => {
    expect(freshnessScore(null, "news", NOW).value).toBe(0.45);
    expect(freshnessScore("not-a-date", "news", NOW).value).toBe(0.45);
  });

  it("penalises future dates", () => {
    const future = freshnessScore("2026-02-01T00:00:00Z", "info", NOW);
    expect(future.value).toBe(0.2);
    expect(future.reason).toContain("future");
  });
});

describe("corroboration clustering", () => {
  it("counts independent domains, not syndicated copies", () => {
    const shared = "The same wire story text about the same event.";
    const sources = [
      source({ url: "https://a.example/story", title: "Coastal flooding hits the region", snippet: shared }),
      source({ url: "https://b.example/story", title: "Coastal flooding hits the region", snippet: shared }),
      source({ url: "https://c.example/story", title: "Coastal flooding hits the region", snippet: shared }),
    ];
    const clusters = clusterSources(sources);
    const info = clusters.get(sources[0].url);
    expect(info?.clusterSize).toBe(3);
    expect(info?.distinctDomains).toBe(3);
    expect(info?.value).toBe(0.85);
    expect(info?.duplicates).toEqual([]);
  });

  it("flags repeated URLs as duplicates", () => {
    const sourceA = source({ url: "https://a.example/story", title: "Same story headline here", snippet: "Body" });
    const sourceB = source({ url: "https://a.example/story", title: "Same story headline here", snippet: "Body" });
    const clusters = clusterSources([sourceA, sourceB]);
    expect(clusters.get(sourceA.url)?.duplicates).toContain(sourceA.url);
    expect(clusters.get(sourceA.url)?.distinctDomains).toBe(1);
  });

  it("keeps unrelated stories separate", () => {
    const clusters = clusterSources([
      source({ url: "https://a.example/one", title: "Quantum computing milestone announced", snippet: "Qubits" }),
      source({ url: "https://b.example/two", title: "Coffee prices rise after drought", snippet: "Beans" }),
    ]);
    expect(clusters.get("https://a.example/one")?.clusterSize).toBe(1);
    expect(clusters.get("https://b.example/two")?.clusterSize).toBe(1);
  });
});

describe("spam signals", () => {
  it("penalises clickbait, capitalisation and shorteners", () => {
    const spam = spamScore(
      source({
        url: "https://bit.ly/abc",
        title: "YOU WON'T BELIEVE THIS MIRACLE CURE!!!",
        snippet: "Act now, limited time offer.",
      }),
      [source({ url: "https://bit.ly/abc" })],
    );
    expect(spam.flags).toContain("URL shortener hides destination");
    expect(spam.flags.some((flag) => flag.startsWith("Clickbait phrase"))).toBe(true);
    expect(spam.flags).toContain("Mostly capitalised title");
    expect(spam.flags).toContain("Repeated punctuation in title");
    expect(spam.value).toBeGreaterThan(0.3);
    expect(spam.value).toBeLessThanOrEqual(0.55);
  });

  it("does not flag ordinary headlines", () => {
    const spam = spamScore(
      source({ url: "https://www.nist.gov/news", title: "NIST publishes new security guidance", snippet: "The framework..." }),
      [source({ url: "https://www.nist.gov/news" })],
    );
    expect(spam.flags).toEqual([]);
    expect(spam.value).toBe(0);
  });
});

describe("score composition", () => {
  it("normalises the first three weights and keeps spam as a penalty", () => {
    const weights = normalizeWeights({ tier: 1, freshness: 1, corroboration: 1, spam: 1 });
    expect(weights.tier + weights.freshness + weights.corroboration).toBeCloseTo(1, 8);
    expect(weights.spam).toBe(1);
    const fallback = normalizeWeights({ tier: 0, freshness: 0, corroboration: 0, spam: 0.5 });
    expect(fallback.tier).toBeCloseTo(1 / 3, 8);
    expect(fallback.spam).toBe(0.15);
  });

  it("computes the documented formula deterministically", () => {
    const item = source({
      url: "https://www.nist.gov/example",
      title: "Security guidance",
      publishedAt: NOW.toISOString(),
    });
    const rank = scoreSource(item, [item], DEFAULT_WEIGHTS, NOW);
    expect(rank.score).toBe(76);
    expect(rank.contributions.tier).toBeGreaterThan(rank.contributions.freshness);
    expect(rank.contributions.spam).toBeLessThanOrEqual(0);
    expect(rank.formula).toContain("clamp");
    expect(rank.reasons.map((reason) => reason.label)).toContain("Freshness");
  });

  it("sorts by score and exposes the breakdown", () => {
    const strong = source({
      url: "https://www.nist.gov/strong",
      title: "Strong primary source",
      publishedAt: NOW.toISOString(),
    });
    const weak = source({
      url: "https://bit.ly/weak",
      title: "SHOCKING SECRET TRICK BUY NOW!!!",
      snippet: "click here",
      publishedAt: null,
    });
    const ranked = rankSources([weak, strong], DEFAULT_WEIGHTS, NOW);
    expect(ranked[0].url).toBe(strong.url);
    expect(ranked[0].rank.score).toBeGreaterThan(ranked[1].rank.score);
    expect(ranked[1].rank.spam.flags.length).toBeGreaterThan(0);
  });

  it("applies a lens adjustment when provided", () => {
    const item = source({ url: "https://example.com/a", title: "A source" });
    const [ranked] = rankSources([item], DEFAULT_WEIGHTS, NOW, () => ({
      delta: 0.1,
      reason: "Lens prefers this source type",
    }));
    expect(ranked.lensAdjustment?.delta).toBe(0.1);
    expect(ranked.rank.reasons.some((reason) => reason.label === "Lens adjustment")).toBe(true);
  });
});

describe("data types", () => {
  it("detects the requested filters from URL and MIME", () => {
    expect(detectDataType("https://example.com/report.pdf")).toBe("pdf");
    expect(detectDataType("https://example.com/photo", "image/jpeg")).toBe("image");
    expect(detectDataType("https://ourworldindata.org/data.csv")).toBe("dataset");
    expect(detectDataType("https://github.com/vercel/next.js")).toBe("code");
    expect(detectDataType("https://youtube.com/watch?v=1")).toBe("video");
    expect(detectDataType("https://example.com/article")).toBe("web");
  });

  it("filters with OR semantics", () => {
    const items = [
      { dataType: "web" as const },
      { dataType: "pdf" as const },
      { dataType: "code" as const },
    ];
    expect(applyDataTypeFilter(items, ["pdf", "code"])).toHaveLength(2);
    expect(applyDataTypeFilter(items, [])).toHaveLength(3);
  });
});
