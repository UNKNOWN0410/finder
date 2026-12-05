import type { LensId, SearchHit } from "../types";
import { detectDataType } from "../trust";
import { safeFetchJson } from "../fetch/safe-fetch";
import type { SearchOptions, SearchProvider } from "./types";

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  published_date?: string;
  raw_content?: string | null;
}

interface TavilyResponse {
  results?: TavilyResult[];
}

export class SearchProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchProviderError";
  }
}

export class TavilySearchProvider implements SearchProvider {
  name = "tavily" as const;
  live = true;
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async search(query: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
    const body = JSON.stringify({
      query,
      search_depth: "basic",
      max_results: Math.min(opts.limit ?? 10, 20),
      include_answer: false,
      include_raw_content: false,
      include_images: false,
      topic: "general",
      ...(opts.includeDomains?.length ? { include_domains: opts.includeDomains } : {}),
    });

    let response;
    try {
      response = await safeFetchJson<TavilyResponse>("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body,
        timeoutMs: 12_000,
        maxBytes: 2 * 1024 * 1024,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SearchProviderError(`Tavily search failed: ${message}`);
    }

    if (response.status >= 400) {
      throw new SearchProviderError(`Tavily returned HTTP ${response.status}`);
    }

    const results = response.data.results ?? [];
    const seen = new Set<string>();
    const hits: SearchHit[] = [];
    for (const result of results) {
      if (!result.url || !result.title) continue;
      if (!/^https?:\/\//i.test(result.url)) continue;
      if (seen.has(result.url)) continue;
      seen.add(result.url);
      const published =
        result.published_date && Number.isFinite(Date.parse(result.published_date))
          ? new Date(result.published_date).toISOString()
          : null;
      hits.push({
        url: result.url,
        title: result.title.slice(0, 300),
        snippet: (result.content ?? "").slice(0, 1200),
        sourceName: (() => {
          try {
            return new URL(result.url).hostname.replace(/^www\./, "");
          } catch {
            return undefined;
          }
        })(),
        publishedAt: published,
        dataType: detectDataType(result.url),
        providerScore: typeof result.score === "number" ? result.score : undefined,
      });
    }
    return hits;
  }
}

export function searchProviderForLens(provider: SearchProvider, lens: LensId): SearchProvider {
  return provider.name === "mock"
    ? new (provider.constructor as new () => SearchProvider)()
    : provider;
}
