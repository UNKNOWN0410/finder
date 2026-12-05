import type { SearchResponse } from "./types";

export interface CachedPage {
  ok: boolean;
  status?: number;
  title?: string;
  text?: string;
  publishedAt?: string | null;
  dateConfidence?: "metadata-derived" | "llm-extracted" | "unknown";
  location?: {
    label: string;
    kind: "publisher" | "event";
    confidence: "metadata-derived" | "llm-extracted" | "unknown";
    lat?: number;
    lon?: number;
    note?: string;
  } | null;
  contentType?: string;
  note?: string;
}

export interface CacheStore {
  getSearch(key: string): Promise<SearchResponse | null>;
  setSearch(key: string, value: SearchResponse, ttlSeconds?: number): Promise<void>;
  getPage(url: string): Promise<CachedPage | null>;
  setPage(url: string, value: CachedPage, ttlSeconds?: number): Promise<void>;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

/** In-memory cache used by tests and as a fallback when SQLite is unavailable. */
export class MemoryCache implements CacheStore {
  private searches = new Map<string, Entry<SearchResponse>>();
  private pages = new Map<string, Entry<CachedPage>>();
  private maxEntries: number;

  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries;
  }

  private prune<T>(map: Map<string, Entry<T>>) {
    const now = Date.now();
    for (const [key, entry] of map) {
      if (entry.expiresAt <= now) map.delete(key);
    }
    while (map.size > this.maxEntries) {
      const first = map.keys().next().value;
      if (first === undefined) break;
      map.delete(first);
    }
  }

  async getSearch(key: string): Promise<SearchResponse | null> {
    this.prune(this.searches);
    const hit = this.searches.get(key);
    return hit ? hit.value : null;
  }

  async setSearch(key: string, value: SearchResponse, ttlSeconds = 900): Promise<void> {
    this.prune(this.searches);
    this.searches.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async getPage(url: string): Promise<CachedPage | null> {
    this.prune(this.pages);
    const hit = this.pages.get(url);
    return hit ? hit.value : null;
  }

  async setPage(url: string, value: CachedPage, ttlSeconds = 86_400): Promise<void> {
    this.prune(this.pages);
    this.pages.set(url, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  clear(): void {
    this.searches.clear();
    this.pages.clear();
  }
}
