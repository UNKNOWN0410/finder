import type { LensId, SearchHit } from "../types";

export interface SearchOptions {
  limit?: number;
  lens?: LensId;
  includeDomains?: string[];
}

export interface SearchProvider {
  /** Stable id used in the cache key; "mock" enables demo labelling. */
  name: string;
  live: boolean;
  search(query: string, opts?: SearchOptions): Promise<SearchHit[]>;
}
