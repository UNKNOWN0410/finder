export const LENS_IDS = ["info", "documents", "coding", "design", "games", "news", "stocks"] as const;
export type LensId = (typeof LENS_IDS)[number];

export const DATA_TYPES = ["web", "pdf", "image", "dataset", "code", "video"] as const;
export type DataType = (typeof DATA_TYPES)[number];

export const DATE_CONFIDENCES = ["metadata-derived", "llm-extracted", "unknown"] as const;
export type DateConfidence = (typeof DATE_CONFIDENCES)[number];

export type LocationKind = "publisher" | "event";
export const LOCATION_CONFIDENCES = ["metadata-derived", "llm-extracted", "unknown"] as const;
export type LocationConfidence = (typeof LOCATION_CONFIDENCES)[number];

export interface SourceLocation {
  label: string;
  kind: LocationKind;
  confidence: LocationConfidence;
  lat?: number;
  lon?: number;
  note?: string;
}

/** Normalised hit returned by any search provider. */
export interface SearchHit {
  url: string;
  title: string;
  snippet: string;
  sourceName?: string;
  publishedAt?: string | null;
  mime?: string | null;
  dataType?: DataType;
  providerScore?: number;
  /** Optional raw metadata from providers (e.g. GitHub stars). */
  meta?: Record<string, string | number | boolean | null>;
}

export interface RawSource extends SearchHit {
  id: string; // S1, S2, ... assigned by the pipeline
  lens: LensId;
  retrievedAt: string;
  dataType: DataType;
  publishedAt: string | null;
  dateConfidence: DateConfidence;
  location: SourceLocation | null;
  /** Set when the page was actually fetched (not just a provider snippet). */
  fetched: boolean;
  fetchNote?: string;
  contentHash?: string;
  text?: string;
  /** Provider-supplied display metadata (e.g. image preview, stars). Never instructions. */
  meta?: SearchHit["meta"];
}

export interface RankWeights {
  tier: number;
  freshness: number;
  corroboration: number;
  spam: number;
}

export const DEFAULT_WEIGHTS: RankWeights = {
  tier: 0.4,
  freshness: 0.2,
  corroboration: 0.25,
  spam: 0.15,
};

export interface RankReason {
  label: string;
  detail: string;
  direction: "up" | "down" | "neutral";
}

export interface RankBreakdown {
  tier: { value: number; label: string; host: string };
  freshness: { value: number; ageDays: number | null; halfLifeDays: number };
  corroboration: {
    value: number;
    clusterSize: number;
    distinctDomains: number;
    clusterId: string;
    duplicates: string[];
  };
  spam: { value: number; flags: string[] };
  weights: RankWeights;
  contributions: { tier: number; freshness: number; corroboration: number; spam: number };
  raw: number;
  score: number; // 0..100 rounded
  reasons: RankReason[];
  formula: string;
}

export interface RankedSource extends RawSource {
  rank: RankBreakdown;
  lensAdjustment?: { delta: number; reason: string };
}

export interface LensRankContext {
  now: Date;
  allSources: RawSource[];
  query: string;
  filters: DataType[];
}

export interface LensRankAdjustment {
  delta?: number;
  halfLifeDays?: number;
  reason?: string;
}

export interface LensSourceContext {
  query: string;
  filters: DataType[];
  limit: number;
  now: Date;
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
  /** Search through the configured provider. */
  search: (query: string, opts?: { limit?: number; includeDomains?: string[] }) => Promise<SearchHit[]>;
}

/**
 * A lens is a folder exposing sources(), rank(), cardComponent() and a router
 * description. `cardComponent` is a stable id resolved by the client card
 * registry so lens modules stay server-safe.
 */
export interface Lens {
  id: LensId;
  name: string;
  tagline: string;
  accent: string;
  routerDescription: string;
  cardComponent: string;
  defaultFilters: DataType[];
  freshnessHalfLifeDays: number;
  sources(ctx: LensSourceContext): Promise<SearchHit[]>;
  rank(source: RawSource, ctx: LensRankContext): LensRankAdjustment;
}

export interface LensRoute {
  lens: LensId;
  confidence: number;
  reason: string;
}

export interface RouterResult {
  lenses: LensRoute[];
  mode: "auto" | "manual";
  usedModel: boolean;
  note?: string;
}

export interface BudgetConfig {
  maxPages: number;
  maxSummaries: number;
}

export interface BudgetState {
  pagesUsed: number;
  summariesUsed: number;
  pagesSkipped: number;
  summariesSkipped: number;
}

export interface SynthesisResult {
  summary: string;
  citations: string[];
  model: string;
  demo: boolean;
  guarded: boolean;
  findings: Array<{ type: string; detail: string; severity: "low" | "medium" | "high" }>;
}

export interface SearchRequest {
  query: string;
  lenses: LensId[];
  mode: "auto" | "manual";
  filters: DataType[];
  weights: RankWeights;
  budget: BudgetConfig;
  conversation: Array<{ role: "user" | "assistant"; content: string }>;
}

export interface SearchResponse {
  id: string;
  query: string;
  router: RouterResult;
  sources: RankedSource[];
  synthesis: SynthesisResult | null;
  budget: BudgetState;
  warnings: string[];
  cached: boolean;
  demoMode: boolean;
  createdAt: string;
}

export const APP_NAME = "Finder";
export const APP_VERSION = "1.0.0";
