import { createHash, randomUUID } from "node:crypto";
import type {
  DataType,
  LensId,
  RankedSource,
  RawSource,
  RouterResult,
  SearchRequest,
  SearchResponse,
  SynthesisResult,
  SearchHit,
} from "./types";
import { DEFAULT_WEIGHTS } from "./types";
import { getLens } from "@/lenses";
import { applyDataTypeFilter, detectDataType, rankSources, tierForHost } from "./trust";
import { sanitizeText, validatePublishedDate, publisherLocation, extractEventLocation } from "./sanitize";
import { cacheKey as makeCacheKey, hostOf, normalizeUrl, truncate } from "./url";
import { QueryBudget } from "./budget";
import type { CacheStore } from "./cache";
import type { PageLoader, PageAuditEvent } from "./fetch/page-loader";
import { MockSynthesizer, type Synthesizer } from "./llm/synthesize";
import { routeRequest, type RouteInput } from "./llm/router";
import type { SearchProvider } from "./search/types";

export type SearchEvent =
  | { type: "router"; router: RouterResult }
  | { type: "lens"; lens: LensId; count: number }
  | { type: "progress"; stage: string; detail: string }
  | { type: "sources"; sources: RankedSource[] }
  | { type: "synthesis"; synthesis: SynthesisResult }
  | { type: "warning"; message: string }
  | { type: "done"; response: SearchResponse };

export interface PipelineDeps {
  provider: SearchProvider;
  router?: (input: RouteInput) => Promise<RouterResult>;
  synthesizer?: Synthesizer;
  pageLoader?: PageLoader;
  cache?: CacheStore;
  audit?: (event: PageAuditEvent) => void | Promise<void>;
  now?: Date;
  demoMode?: boolean;
  eventSink?: (event: SearchEvent) => void | Promise<void>;
}

const REFINEMENT = /^(more like this|similar|simpler|shorter|expand|after \d{4}|before \d{4}|since \d{4}|what about|and |only )/i;

function emit(deps: PipelineDeps, event: SearchEvent): void {
  try {
    void deps.eventSink?.(event);
  } catch {
    // streaming hooks must not break the pipeline
  }
}

function toRawSource(hit: { url: string; title: string; snippet: string; sourceName?: string; publishedAt?: string | null; mime?: string | null; dataType?: DataType; providerScore?: number; meta?: SearchHit["meta"] }, lens: LensId, now: Date): RawSource | null {
  const url = normalizeUrl(hit.url);
  if (!url) return null;
  const published = validatePublishedDate(hit.publishedAt ?? null);
  return {
    id: "",
    url,
    title: sanitizeText(hit.title || hostOf(url) || "Untitled").slice(0, 300),
    snippet: sanitizeText(hit.snippet ?? "").slice(0, 1200),
    sourceName: hit.sourceName ? sanitizeText(hit.sourceName).slice(0, 120) : hostOf(url),
    publishedAt: published,
    dateConfidence: published ? "metadata-derived" : "unknown",
    mime: hit.mime ?? null,
    dataType: hit.dataType ?? detectDataType(url, hit.mime),
    providerScore: hit.providerScore,
    meta: hit.meta,
    lens,
    retrievedAt: now.toISOString(),
    location: null,
    fetched: false,
  };
}

function yearConstraint(query: string): { after?: number; before?: number } {
  const after = query.match(/(?:after|since)\s+(\d{4})/i);
  const before = query.match(/(?:before|until)\s+(\d{4})/i);
  return {
    after: after ? Number(after[1]) : undefined,
    before: before ? Number(before[1]) : undefined,
  };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export interface PipelineResult {
  response: import("./types").SearchResponse;
  cacheKey: string;
}

export async function runSearch(request: SearchRequest, deps: PipelineDeps): Promise<PipelineResult> {
  const now = deps.now ?? new Date();
  const warnings: string[] = [];
  const demoMode = deps.demoMode ?? deps.provider.name === "mock";
  const weights = request.weights ?? DEFAULT_WEIGHTS;
  const budget = new QueryBudget(request.budget);
  const cache = deps.cache;
  const key = makeCacheKey({
    v: 3,
    q: request.query,
    lenses: request.mode === "manual" ? [...request.lenses].sort() : "auto",
    filters: [...(request.filters ?? [])].sort(),
    weights,
    budget: budget.config,
    conversation: (request.conversation ?? []).slice(-2),
    provider: deps.provider.name,
  });

  if (cache) {
    const cached = await cache.getSearch(key);
    if (cached) {
      const response = {
        ...cached,
        cached: true,
        warnings: [...cached.warnings, "Served from cache (15-minute TTL)."],
      };
      emit(deps, { type: "router", router: response.router });
      emit(deps, { type: "sources", sources: response.sources });
      if (response.synthesis) emit(deps, { type: "synthesis", synthesis: response.synthesis });
      emit(deps, { type: "done", response });
      return { response, cacheKey: key };
    }
  }

  const routerFn = deps.router ?? routeRequest;
  const router = await routerFn({
    query: request.query,
    mode: request.mode,
    manual: request.lenses,
    conversation: request.conversation ?? [],
  });
  emit(deps, { type: "router", router });
  if (router.note) warnings.push(router.note);

  const previousUser = [...(request.conversation ?? [])].reverse().find((m) => m.role === "user");
  const searchQuery =
    REFINEMENT.test(request.query.trim()) && previousUser
      ? `${previousUser.content} ${request.query}`.slice(0, 500)
      : request.query;

  const collected: RawSource[] = [];
  const lensErrors: string[] = [];

  await Promise.all(
    router.lenses.map(async (route) => {
      const lens = getLens(route.lens);
      try {
        const hits = await lens.sources({
          query: searchQuery,
          filters: request.filters ?? [],
          limit: 12,
          now,
          conversation: request.conversation ?? [],
          search: (q, opts) =>
            deps.provider.search(q, { limit: opts?.limit ?? 12, includeDomains: opts?.includeDomains, lens: route.lens }),
        });
        let added = 0;
        for (const hit of hits.slice(0, 15)) {
          const raw = toRawSource(hit, route.lens, now);
          if (raw) {
            collected.push(raw);
            added++;
          }
        }
        emit(deps, { type: "lens", lens: route.lens, count: added });
      } catch (error) {
        lensErrors.push(route.lens);
        emit(deps, { type: "warning", message: `${lens.name} lens failed; continuing with others.` });
        void error;
      }
    }),
  );

  if (lensErrors.length) {
    warnings.push(`Lens provider error for: ${lensErrors.join(", ")}. Results are partial.`);
  }

  const deduped = new Map<string, RawSource>();
  for (const source of collected) {
    const existing = deduped.get(source.url);
    if (!existing) {
      deduped.set(source.url, source);
      continue;
    }
    // Keep the stronger provider signal; preserve the first lens attribution.
    if ((source.providerScore ?? 0) > (existing.providerScore ?? 0)) {
      deduped.set(source.url, { ...source, lens: existing.lens });
    }
  }

  let sources = applyDataTypeFilter([...deduped.values()], request.filters ?? []);
  // Stable citation ids assigned once, after URL dedupe, so [S3] always means
  // the same source in the brief, the receipts and the UI.
  sources = sources.map((source, index) => ({ ...source, id: `S${index + 1}` }));
  if (!sources.length) {
    warnings.push(
      (request.filters ?? []).length
        ? "No results matched the selected data-type filters. Try removing a filter."
        : "No sources matched this query. Try broader terms or another lens.",
    );
  }

  // Enrich the pages most likely to matter, within budget.
  const fetchable = [...sources]
    .filter((s) => s.dataType === "web" || s.dataType === "code")
    .sort((a, b) => (b.providerScore ?? 0) - (a.providerScore ?? 0));

  const pageLoader = deps.pageLoader;
  if (pageLoader) {
    await mapLimit(fetchable, 4, async (source) => {
      const dataType = detectDataType(source.url, source.mime);
      if (dataType !== "web" && dataType !== "code") return;
      if (!budget.tryFetch()) {
        source.fetchNote = "Per-query fetch budget reached; using provider snippet only.";
        return;
      }
      emit(deps, { type: "progress", stage: "fetch", detail: `Fetching ${hostOf(source.url)}` });
      try {
        const page = await pageLoader.load(source.url);
        if (page.ok) {
          source.fetched = true;
          source.text = page.text;
          source.contentHash = createHash("sha256").update(page.text ?? "").digest("hex").slice(0, 24);
          source.publishedAt = page.publishedAt ?? source.publishedAt;
          source.dateConfidence = page.publishedAt ? "metadata-derived" : source.dateConfidence;
          const eventLocation = page.text ? extractEventLocation(page.text) : null;
          source.location = eventLocation ?? page.location ?? publisherLocation(hostOf(source.url));
          if (page.title && (!source.title || source.title.length < 4)) source.title = page.title;
          source.fetchNote = page.note;
        } else {
          source.fetchNote = page.note ?? "Page could not be fetched";
        }
      } catch {
        source.fetchNote = "Page fetch failed; using provider snippet only.";
      }
    });
  } else {
    for (const source of fetchable) {
      source.fetchNote = "Page fetching disabled in this environment; using provider snippet only.";
    }
  }

  for (const source of sources) {
    if (source.location) continue;
    if (source.text) {
      source.location = extractEventLocation(source.text) ?? publisherLocation(hostOf(source.url));
    } else {
      source.location = publisherLocation(hostOf(source.url));
    }
  }

  // Date refinement is applied honestly: undated items are excluded when a
  // year filter is present, and that exclusion is reported.
  const constraint = yearConstraint(request.query);
  if (constraint.after || constraint.before) {
    const beforeCount = sources.length;
    sources = sources.filter((s) => {
      if (!s.publishedAt) return false;
      const year = new Date(s.publishedAt).getUTCFullYear();
      if (constraint.after && year <= constraint.after) return false;
      if (constraint.before && year >= constraint.before) return false;
      return true;
    });
    const excluded = beforeCount - sources.length;
    if (excluded > 0) {
      warnings.push(
        `${excluded} result(s) excluded by the date refinement (including items with unknown dates, which are never guessed).`,
      );
    }
  }

  const ranked = rankSources(sources, weights, now, (source) => {
    const lens = getLens(source.lens);
    return lens.rank(source, {
      now,
      allSources: sources,
      query: request.query,
      filters: request.filters ?? [],
    });
  }).slice(0, 40);

  let synthesis: SynthesisResult | null = null;
  if (ranked.length && budget.trySummarize()) {
    const synthesizer = deps.synthesizer ?? new MockSynthesizer();
    try {
      synthesis = await synthesizer.summarize({
        query: request.query,
        sources: ranked.slice(0, 6),
        conversation: request.conversation ?? [],
        style: /simpler|shorter/i.test(request.query) ? "simpler" : "default",
      });
      if (synthesis.findings.some((f) => f.severity === "high")) {
        warnings.push("Output guard blocked or redacted part of the model response. Review the security notes.");
      }
      emit(deps, { type: "synthesis", synthesis });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`Synthesis failed (${truncate(message, 120)}). Showing sources without a brief.`);
      try {
        synthesis = await new MockSynthesizer().summarize({
          query: request.query,
          sources: ranked.slice(0, 6),
          conversation: request.conversation ?? [],
          style: "default",
        });
      } catch {
        synthesis = null;
      }
    }
  } else if (ranked.length) {
    warnings.push("Summaries are disabled or the per-query summary budget is exhausted; showing ranked cards only.");
  }

  if (demoMode) {
    warnings.unshift(
      "Demo mode: no live search key is configured. Results come from a labelled fixture corpus of real URLs; no pages were fetched unless cached.",
    );
  }
  if (budget.snapshot().pagesSkipped > 0) {
    warnings.push(`${budget.snapshot().pagesSkipped} page fetch(es) skipped by the per-query budget.`);
  }
  if (ranked.some((s) => s.fetchNote?.includes("robots.txt"))) {
    warnings.push("Some pages were not fetched because robots.txt disallows them. Snippets are shown instead.");
  }
  if (ranked.some((s) => s.fetchNote?.includes("blocked"))) {
    warnings.push("One or more outbound fetches were blocked by the SSRF-safe fetcher. See the security dashboard.");
  }

  const response = {
    id: randomUUID(),
    query: request.query,
    router,
    sources: ranked,
    synthesis,
    budget: budget.snapshot(),
    warnings,
    cached: false,
    demoMode,
    createdAt: now.toISOString(),
  };

  // Emit cards in small batches for a streaming UI.
  for (let i = 0; i < ranked.length; i += 4) {
    emit(deps, { type: "sources", sources: ranked.slice(0, i + 4) });
  }
  emit(deps, { type: "done", response });

  if (cache && JSON.stringify(response).length < 512_000) {
    await cache.setSearch(key, response, 900).catch(() => undefined);
  }

  return { response, cacheKey: key };
}
