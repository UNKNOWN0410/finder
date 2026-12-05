import type { SearchProvider } from "./types";
import { MockSearchProvider } from "./mock";
import { TavilySearchProvider } from "./tavily";

let cached: SearchProvider | null = null;

export function getSearchProvider(): SearchProvider {
  if (cached) return cached;
  const key = process.env.TAVILY_API_KEY?.trim();
  const configured = (process.env.SEARCH_PROVIDER ?? "tavily").toLowerCase();
  if (configured === "tavily" && key) {
    cached = new TavilySearchProvider(key);
  } else {
    cached = new MockSearchProvider();
  }
  return cached;
}

export function resetSearchProviderForTests(): void {
  cached = null;
}
