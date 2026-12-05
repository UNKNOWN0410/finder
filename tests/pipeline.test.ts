import { describe, expect, it, vi } from "vitest";
import { runSearch, type SearchEvent } from "@/lib/pipeline";
import { MemoryCache } from "@/lib/cache";
import type { SearchProvider } from "@/lib/search/types";
import type { RouterResult, SearchHit, SearchRequest } from "@/lib/types";
import { DEFAULT_WEIGHTS } from "@/lib/types";

const ROUTER: RouterResult = {
  lenses: [{ lens: "info", confidence: 1, reason: "test route" }],
  mode: "manual",
  usedModel: false,
};

function request(partial: Partial<SearchRequest> = {}): SearchRequest {
  return {
    query: "test query",
    lenses: [],
    mode: "auto",
    filters: [],
    weights: DEFAULT_WEIGHTS,
    budget: { maxPages: 12, maxSummaries: 6 },
    conversation: [],
    ...partial,
  };
}

function provider(hits: SearchHit[], spy?: (query: string) => void): SearchProvider {
  return {
    name: "mock",
    live: false,
    async search(query) {
      spy?.(query);
      return hits;
    },
  };
}

const HITS: SearchHit[] = [
  {
    url: "https://www.nist.gov/guidance?utm_source=newsletter",
    title: "NIST security guidance",
    snippet: "Guidance for secure software development.",
    publishedAt: "2024-04-01",
    providerScore: 0.8,
  },
  {
    url: "https://www.nist.gov/guidance",
    title: "NIST security guidance",
    snippet: "Guidance for secure software development.",
    publishedAt: "2024-04-01",
    providerScore: 0.95,
  },
  {
    url: "https://medium.com/@writer/testing-notes",
    title: "Notes on software testing",
    snippet: "A practitioner blog post.",
    publishedAt: "2024-05-01",
    providerScore: 0.6,
  },
  {
    url: "https://example.com/old-post",
    title: "An older post",
    snippet: "Historical commentary.",
    publishedAt: "2020-01-01",
    providerScore: 0.5,
  },
];

describe("runSearch", () => {
  it("dedupes URLs and assigns stable citation ids after filtering", async () => {
    const events: SearchEvent[] = [];
    const result = await runSearch(request(), {
      provider: provider(HITS),
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
      eventSink: (event) => void events.push(event),
    });

    const { response } = result;
    expect(response.sources).toHaveLength(3);
    expect(response.sources.map((source) => source.id)).toEqual(["S1", "S2", "S3"]);
    expect(new Set(response.sources.map((source) => source.url)).size).toBe(3);
    expect(response.sources.find((source) => source.url.includes("nist.gov"))?.providerScore).toBe(0.95);
    expect(response.synthesis?.citations.every((id) => /^S\d+$/.test(id))).toBe(true);
    expect(response.demoMode).toBe(true);
    expect(response.warnings.some((warning) => warning.includes("Demo mode"))).toBe(true);
    expect(events.some((event) => event.type === "done")).toBe(true);
  });

  it("filters by data type before assigning ids", async () => {
    const hits: SearchHit[] = [
      { url: "https://example.com/a.pdf", title: "PDF report", snippet: "A report.", mime: "application/pdf" },
      { url: "https://example.com/b", title: "Web article", snippet: "An article." },
    ];
    const { response } = await runSearch(request({ filters: ["pdf"] }), {
      provider: provider(hits),
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(response.sources).toHaveLength(1);
    expect(response.sources[0].id).toBe("S1");
    expect(response.sources[0].dataType).toBe("pdf");
  });

  it("applies year refinements and reports excluded undated items", async () => {
    const { response } = await runSearch(request({ query: "testing after 2023" }), {
      provider: provider(HITS),
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(response.sources.every((source) => new Date(source.publishedAt ?? 0).getUTCFullYear() > 2023)).toBe(true);
    expect(response.warnings.some((warning) => warning.includes("excluded by the date refinement"))).toBe(true);
  });

  it("respects the summary budget and says so", async () => {
    const { response } = await runSearch(request({ budget: { maxPages: 12, maxSummaries: 0 } }), {
      provider: provider(HITS),
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(response.synthesis).toBeNull();
    expect(response.warnings.some((warning) => warning.toLowerCase().includes("summaries are disabled"))).toBe(true);
  });

  it("keeps partial results when the lens provider fails", async () => {
    const failing: SearchProvider = {
      name: "mock",
      live: false,
      async search() {
        throw new Error("provider down");
      },
    };
    const { response } = await runSearch(request(), {
      provider: failing,
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(response.sources).toEqual([]);
    expect(response.synthesis).toBeNull();
    expect(response.warnings.some((warning) => warning.includes("Lens provider error"))).toBe(true);
  });

  it("serves a second identical search from cache", async () => {
    const cache = new MemoryCache();
    const deps = {
      provider: provider(HITS),
      router: async () => ROUTER,
      now: new Date("2026-01-01T00:00:00Z"),
      cache,
    };
    const first = await runSearch(request(), deps);
    expect(first.response.cached).toBe(false);
    const second = await runSearch(request(), deps);
    expect(second.response.cached).toBe(true);
    expect(second.response.warnings.some((warning) => warning.includes("cache"))).toBe(true);
  });

  it("combines a refinement with the previous user question", async () => {
    let seen = "";
    await runSearch(
      request({
        query: "more like this",
        conversation: [{ role: "user", content: "climate science evidence" }],
      }),
      {
        provider: provider(HITS, (query) => {
          seen = query;
        }),
        router: async () => ROUTER,
        now: new Date("2026-01-01T00:00:00Z"),
      },
    );
    expect(seen).toContain("climate science evidence");
    expect(seen).toContain("more like this");
  });

  it("enforces the page fetch budget", async () => {
    const load = vi.fn(async () => ({ ok: true, text: "page body", publishedAt: null, location: null, note: "ok" }));
    const pageHits: SearchHit[] = Array.from({ length: 5 }, (_, index) => ({
      url: `https://site${index}.example/page`,
      title: `Page ${index}`,
      snippet: "Snippet",
    }));
    const { response } = await runSearch(request({ budget: { maxPages: 2, maxSummaries: 1 } }), {
      provider: provider(pageHits),
      router: async () => ROUTER,
      pageLoader: { load },
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(response.budget.pagesUsed).toBe(2);
    expect(response.sources.filter((source) => source.fetchNote?.includes("budget")).length).toBeGreaterThan(0);
  });
});
