"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { DataType, LensId, RankedSource, RankWeights, SearchResponse } from "@/lib/types";
import { DATA_TYPES, DEFAULT_WEIGHTS } from "@/lib/types";
import type { SearchEvent } from "@/lib/pipeline";
import type { BoardState } from "@/lib/client/board-types";
import { LENS_LIST, lensMeta } from "@/lib/lens-meta";
import { apiFetch, csrfHeaders, useSession } from "@/lib/client/api";
import { SourceCard } from "./SourceCard";
import { StockTicker } from "./StockTicker";
import { DualTimeline } from "./DualTimeline";
import { ComparePanel } from "./ComparePanel";
import { Synthesis } from "./Synthesis";

const EXAMPLES = [
  "What does the latest IPCC synthesis say about attribution of extreme heat?",
  "How does indirect prompt injection work in retrieval-augmented apps?",
  "Find primary data on global electricity access since 2015",
  "Design references for a restrained editorial dashboard",
];

interface CollectionLite {
  id: string;
  name: string;
}

function normalizeWeights(weights: RankWeights): RankWeights {
  const total = weights.tier + weights.freshness + weights.corroboration + weights.spam || 1;
  return {
    tier: Number((weights.tier / total).toFixed(3)),
    freshness: Number((weights.freshness / total).toFixed(3)),
    corroboration: Number((weights.corroboration / total).toFixed(3)),
    spam: Number((weights.spam / total).toFixed(3)),
  };
}

export function SearchApp() {
  const session = useSession();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [lenses, setLenses] = useState<LensId[]>([]);
  const [filters, setFilters] = useState<DataType[]>([]);
  const [weights, setWeights] = useState<RankWeights>(DEFAULT_WEIGHTS);
  const [maxPages, setMaxPages] = useState(12);
  const [maxSummaries, setMaxSummaries] = useState(6);
  const [showWeights, setShowWeights] = useState(false);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [partialSources, setPartialSources] = useState<RankedSource[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [conversation, setConversation] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [compare, setCompare] = useState<RankedSource[]>([]);
  const [collections, setCollections] = useState<CollectionLite[] | null>(null);
  const [saveFor, setSaveFor] = useState<RankedSource | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Record<string, unknown> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const activeSources = result?.sources ?? partialSources;

  const runSearch = useCallback(
    async (overrideQuery?: string, refine = false) => {
      const text = (overrideQuery ?? query).trim();
      if (text.length < 2) {
        setError("Type at least two characters.");
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      setResult(null);
      setPartialSources([]);
      setWarnings([]);
      setProgress("Starting");
      setStage("router");
      setReceipt(null);

      const payload = {
        query: text,
        lenses,
        mode,
        filters,
        weights: normalizeWeights(weights),
        budget: { maxPages, maxSummaries },
        conversation: refine ? conversation : [],
      };

      try {
        const response = await fetch("/api/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
          credentials: "same-origin",
        });
        if (!response.ok || !response.body) {
          const data = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(data?.error?.message ?? `Search failed (${response.status})`);
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let nextConversation: Array<{ role: "user" | "assistant"; content: string }> = refine
          ? conversation
          : [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf("\n");
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
            if (!line) continue;
            let event: (SearchEvent & { snapshotId?: string | null }) | { type: "error"; message: string };
            try {
              event = JSON.parse(line);
            } catch {
              continue;
            }
            if (event.type === "router") {
              const active = event.router.lenses.map((route) => lensMeta(route.lens).name).join(", ");
              setProgress(`Routed to ${active || "no lens"}${event.router.usedModel ? " (model)" : " (heuristic)"}`);
              setStage("gather");
            } else if (event.type === "lens") {
              setProgress(`${lensMeta(event.lens).name}: ${event.count} candidate${event.count === 1 ? "" : "s"}`);
            } else if (event.type === "progress") {
              setProgress(event.detail);
              setStage(event.stage);
            } else if (event.type === "sources") {
              setPartialSources(event.sources);
              setProgress(`Ranked ${event.sources.length} sources`);
              setStage("rank");
            } else if (event.type === "synthesis") {
              setStage("synthesis");
            } else if (event.type === "warning") {
              setWarnings((current) => (current.includes(event.message) ? current : [...current, event.message]));
            } else if (event.type === "done") {
              setResult(event.response);
              setPartialSources(event.response.sources);
              setWarnings((current) => [...new Set([...current, ...event.response.warnings])]);
              setProgress(null);
              setStage(null);
              nextConversation = [
                ...(refine ? conversation : []),
                { role: "user", content: text },
                { role: "assistant", content: event.response.synthesis?.summary.slice(0, 400) ?? "" },
              ].filter((message) => message.content) as typeof conversation;
              setConversation(nextConversation);
              setQuery(text);
            } else if (event.type === "error") {
              throw new Error(event.message);
            }
          }
        }
      } catch (caught) {
        if ((caught as Error).name === "AbortError") return;
        setError(caught instanceof Error ? caught.message : "Search failed.");
        setProgress(null);
        setStage(null);
      } finally {
        setLoading(false);
      }
    },
    [query, lenses, mode, filters, weights, maxPages, maxSummaries, conversation],
  );

  function toggleLens(id: LensId) {
    setLenses((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= 3) return current;
      return [...current, id];
    });
    setMode("manual");
  }

  function toggleFilter(id: DataType) {
    setFilters((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

  function toggleCompare(source: RankedSource) {
    setCompare((current) => {
      if (current.some((item) => item.id === source.id)) return current.filter((item) => item.id !== source.id);
      if (current.length >= 4) return current;
      return [...current, source];
    });
  }

  const loadCollections = useCallback(async () => {
    if (!session.user) return;
    try {
      const data = await apiFetch<{ collections: CollectionLite[] }>("/api/collections");
      setCollections(data.collections);
    } catch {
      setCollections([]);
    }
  }, [session.user]);

  async function saveToCollection(collectionId: string) {
    if (!saveFor || !session.csrfToken) return;
    setSaveBusy(true);
    try {
      await apiFetch(`/api/collections/${collectionId}/items`, {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify({
          url: saveFor.url,
          title: saveFor.title,
          lens: saveFor.lens,
          trustScore: saveFor.rank.score,
          publishedAt: saveFor.publishedAt,
          payload: {
            snippet: saveFor.snippet,
            dateConfidence: saveFor.dateConfidence,
            location: saveFor.location,
            rank: saveFor.rank,
          },
        }),
      });
      setNotice(`Saved “${saveFor.title.slice(0, 60)}”.`);
      setSaveFor(null);
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function createCollectionAndSave(name: string) {
    if (!name.trim() || !session.csrfToken) return;
    setSaveBusy(true);
    try {
      const created = await apiFetch<{ collection: CollectionLite }>("/api/collections", {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify({ name }),
      });
      setCollections((current) => [created.collection, ...(current ?? [])]);
      await saveToCollection(created.collection.id);
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "Could not create collection.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function sendToBoard(source?: RankedSource) {
    if (!session.csrfToken) {
      setNotice("Sign in to use boards.");
      return;
    }
    try {
      let boardId = window.localStorage.getItem("finder:lastBoard");
      let boardState: BoardState | null = null;
      if (boardId) {
        try {
          const data = await apiFetch<{ board: { state: BoardState } }>(`/api/boards/${boardId}`);
          boardState = data.board.state;
        } catch {
          boardId = null;
        }
      }
      if (!boardId || !boardState) {
        const created = await apiFetch<{ board: { id: string; state: BoardState } }>("/api/boards", {
          method: "POST",
          headers: csrfHeaders(session.csrfToken),
          body: JSON.stringify({ name: `Board — ${new Date().toLocaleDateString()}` }),
        });
        boardId = created.board.id;
        boardState = created.board.state;
        window.localStorage.setItem("finder:lastBoard", boardId);
      }
      const existing: BoardState = boardState;
      const items = source ? [source] : activeSources.slice(0, 40);
      const nodes = items.map((item, index) => ({
        id: `${item.id}-${Date.now().toString(36)}-${index}`,
        sourceId: item.id,
        url: item.url,
        title: item.title,
        lens: item.lens,
        trustScore: item.rank.score,
        publishedAt: item.publishedAt,
        x: 40 + (index % 6) * 190,
        y: 40 + Math.floor(index / 6) * 120,
        cluster: item.lens,
        tags: [item.lens],
      }));
      await apiFetch(`/api/boards/${boardId}`, {
        method: "PATCH",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify({
          state: {
            version: 1,
            nodes: [...existing.nodes, ...nodes].slice(-600),
            links: existing.links,
            tags: [...new Set([...existing.tags, ...items.map((item) => item.lens)])],
            updatedAt: new Date().toISOString(),
          },
        }),
      });
      setNotice(source ? "Sent to the board." : "Results sent to the board.");
      window.open(`/board/${boardId}`, "_blank", "noopener,noreferrer");
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "Could not send to board.");
    }
  }

  async function issueReceipt() {
    if (!result || !session.csrfToken) return;
    try {
      const data = await apiFetch<{ receipt: Record<string, unknown> }>("/api/receipts", {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify({ searchId: result.id }),
      });
      setReceipt(data.receipt);
      setNotice("Receipt issued. Export it and verify at /verify.");
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "Could not issue a receipt.");
    }
  }

  function downloadReceipt() {
    if (!receipt) return;
    const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `finder-receipt-${String(receipt.seq ?? "export")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const routerSummary = useMemo(() => {
    if (!result) return null;
    return result.router.lenses.map((route) => ({
      ...route,
      meta: lensMeta(route.lens),
    }));
  }, [result]);

  return (
    <div className={`grid gap-5 ${compare.length > 0 ? "xl:grid-cols-[minmax(0,1fr)_330px]" : ""}`}>
      <div className="min-w-0 space-y-5">
        <section className="panel p-4 sm:p-5">
          <div className="flex items-baseline gap-3">
            <h1 className="font-serif text-2xl font-semibold tracking-tight text-paper sm:text-3xl">Ask anything. Get sources, not vibes.</h1>
          </div>
          <p className="mt-1 text-[13px] text-mute">
            Multi-lens routing, transparent rankings, and a trail you can audit. Every card links to a retrieved page.
          </p>

          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch();
            }}
          >
            <label htmlFor="finder-query" className="sr-only">
              Research question
            </label>
            <textarea
              id="finder-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void runSearch();
                }
              }}
              rows={2}
              maxLength={500}
              placeholder="e.g. How does indirect prompt injection work in RAG apps?"
              className="input min-h-[64px] resize-y text-[15px] leading-relaxed"
            />

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className={`chip ${mode === "auto" ? "chip-active" : ""}`}
                onClick={() => {
                  setMode("auto");
                  setLenses([]);
                }}
                aria-pressed={mode === "auto"}
              >
                Auto
              </button>
              {LENS_LIST.map((lens) => {
                const active = lenses.includes(lens.id);
                return (
                  <button
                    key={lens.id}
                    type="button"
                    className="chip"
                    style={active ? { borderColor: `${lens.color}99`, color: lens.color, backgroundColor: `${lens.color}14` } : undefined}
                    onClick={() => toggleLens(lens.id)}
                    aria-pressed={active}
                    title={lens.description}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: lens.color }} />
                    {lens.name}
                  </button>
                );
              })}
              <span className="ml-auto text-[10px] text-ink-500">{mode === "manual" ? `${lenses.length}/3 lenses` : "router picks lenses"}</span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="label mr-1">Type</span>
              {DATA_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  className={`chip ${filters.includes(type) ? "chip-active" : ""}`}
                  onClick={() => toggleFilter(type)}
                  aria-pressed={filters.includes(type)}
                >
                  {type}
                </button>
              ))}
              <button type="button" className="chip ml-auto" onClick={() => setShowWeights((value) => !value)} aria-expanded={showWeights}>
                Weights & budget
              </button>
            </div>

            {showWeights && (
              <div className="mt-3 animate-rise rounded-xl border border-ink-700 bg-ink-950/50 p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      ["tier", "Domain tier"],
                      ["freshness", "Freshness"],
                      ["corroboration", "Corroboration"],
                      ["spam", "Spam penalty"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block text-[11px] text-mute">
                      <span className="flex justify-between">
                        <span>{label}</span>
                        <span className="font-mono text-paper">{weights[key].toFixed(2)}</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={weights[key]}
                        onChange={(event) => setWeights((current) => ({ ...current, [key]: Number(event.target.value) }))}
                        className="mt-1 w-full accent-acid"
                      />
                    </label>
                  ))}
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block text-[11px] text-mute">
                    <span className="flex justify-between">
                      <span>Max pages fetched</span>
                      <span className="font-mono text-paper">{maxPages}</span>
                    </span>
                    <input type="range" min={1} max={24} value={maxPages} onChange={(event) => setMaxPages(Number(event.target.value))} className="mt-1 w-full accent-acid" />
                  </label>
                  <label className="block text-[11px] text-mute">
                    <span className="flex justify-between">
                      <span>Max summaries</span>
                      <span className="font-mono text-paper">{maxSummaries}</span>
                    </span>
                    <input type="range" min={0} max={12} value={maxSummaries} onChange={(event) => setMaxSummaries(Number(event.target.value))} className="mt-1 w-full accent-acid" />
                  </label>
                </div>
                <p className="mt-2 text-[10px] text-ink-500">
                  Weights are normalised before scoring. Formula: 100 × clamp(tier·wₜ + freshness·w_f + corroboration·w_c − spam·w_s + lens adj.).
                </p>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="submit" className="btn btn-primary px-4" disabled={loading}>
                {loading ? "Researching…" : "Find sources"}
              </button>
              {loading && (
                <button type="button" className="btn" onClick={() => abortRef.current?.abort()}>
                  Stop
                </button>
              )}
              {result && (
                <>
                  <button type="button" className="btn" onClick={() => void sendToBoard()} disabled={!session.user}>
                    Open in board
                  </button>
                  <button type="button" className="btn" onClick={() => void issueReceipt()} disabled={!session.user || Boolean(receipt)}>
                    {receipt ? "Receipt issued" : "Issue receipt"}
                  </button>
                </>
              )}
              <span className="text-[11px] text-ink-500">
                {session.user ? "Snapshots + receipts enabled." : "Sign in for collections, boards and receipts."}
              </span>
            </div>
          </form>

          {!result && !loading && partialSources.length === 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="chip text-left"
                  onClick={() => {
                    setQuery(example);
                    void runSearch(example);
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          )}
        </section>

        {notice && (
          <div className="flex items-start gap-3 rounded-xl border border-acid/30 bg-acid/5 px-3 py-2 text-[12px] text-paper">
            <span>{notice}</span>
            <button type="button" className="ml-auto text-ink-500 hover:text-paper" onClick={() => setNotice(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
        {receipt && (
          <div className="panel flex flex-wrap items-center gap-2 p-3 text-[12px]">
            <span className="text-mute">Receipt #{String(receipt.seq)} · signature {String(receipt.signature).slice(0, 16)}…</span>
            <button type="button" className="btn px-2 py-1 text-[11px]" onClick={downloadReceipt}>
              Download JSON
            </button>
            <a className="btn px-2 py-1 text-[11px]" href="/verify">
              Verify page
            </a>
          </div>
        )}

        {(loading || progress) && (
          <div className="panel flex items-center gap-3 px-4 py-3 text-[12px] text-mute" role="status" aria-live="polite">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-acid opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-acid" />
            </span>
            <span>{progress ?? "Working…"}</span>
            {stage && <span className="ml-auto font-mono text-[10px] uppercase tracking-widest text-ink-500">{stage}</span>}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose/40 bg-rose/10 p-3 text-[13px]">
            <p className="font-medium text-rose">Search failed</p>
            <p className="mt-1 text-mute">{error}</p>
            <button type="button" className="btn mt-2 px-2.5 py-1 text-[11px]" onClick={() => void runSearch()}>
              Try again
            </button>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="rounded-xl border border-ember/30 bg-ember/5 p-3 text-[12px]">
            <p className="label text-ember">Honest caveats</p>
            <ul className="mt-1 space-y-1 text-mute">
              {warnings.map((warning) => (
                <li key={warning}>· {warning}</li>
              ))}
            </ul>
          </div>
        )}

        {result?.demoMode && (
          <div className="rounded-xl border border-ice/30 bg-ice/5 p-3 text-[12px] text-ice">
            Demo corpus: no search-provider key is configured, so results come from a fixed set of real, stable URLs and extractive summaries.
            Configure <code className="font-mono">TAVILY_API_KEY</code> and <code className="font-mono">ANTHROPIC_API_KEY</code> for live retrieval.
          </div>
        )}

        {routerSummary && (
          <section className="panel px-4 py-3" aria-label="Routing explanation">
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">Router</span>
              {routerSummary.map((route) => (
                <span
                  key={route.lens}
                  className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                  style={{ borderColor: `${route.meta.color}66`, color: route.meta.color }}
                  title={route.reason}
                >
                  {route.meta.name} {Math.round(route.confidence * 100)}%
                </span>
              ))}
              <span className="ml-auto text-[10px] text-ink-500">
                {result?.router.usedModel ? "model-routed" : "heuristic routing"}
                {result?.cached ? " · cached" : ""}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-500">
              Budget used: {result?.budget.pagesUsed ?? 0} pages, {result?.budget.summariesUsed ?? 0} summaries
              {(result?.budget.pagesSkipped ?? 0) + (result?.budget.summariesSkipped ?? 0) > 0
                ? ` · skipped ${(result?.budget.pagesSkipped ?? 0) + (result?.budget.summariesSkipped ?? 0)}`
                : ""}
            </p>
          </section>
        )}

        {result?.synthesis && <Synthesis synthesis={result.synthesis} sources={result.sources} query={result.query} />}

        {result?.router.lenses.some((route) => route.lens === "stocks") && <StockTicker query={result.query} />}

        {activeSources.length > 0 && (
          <DualTimeline sources={activeSources} query={result?.query ?? query} focusedId={focusedId} onFocus={setFocusedId} />
        )}

        <section aria-label="Ranked sources" className="space-y-3">
          {activeSources.length > 0 && (
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold text-paper">Sources</h2>
              <span className="text-[11px] text-ink-500">
                {activeSources.length} ranked · trust is a heuristic, not truth · snippets are paraphrased
              </span>
            </div>
          )}
          {activeSources.length === 0 && result && (
            <div className="panel p-6 text-center text-sm text-mute">No sources matched this query with those filters. Try widening the type filter or removing a lens.</div>
          )}
          <div className={`space-y-3 ${focusedId ? "has-focus" : ""}`}>
            {activeSources.map((source, index) => (
              <div key={source.id} id={`source-${source.id}`} className={focusedId === source.id ? "ring-1 ring-acid/50 rounded-2xl" : ""}>
                <SourceCard
                  source={source}
                  index={index}
                  selected={compare.some((item) => item.id === source.id)}
                  onCompare={toggleCompare}
                  onSave={
                    session.user
                      ? (item) => {
                          setSaveFor(item);
                          void loadCollections();
                        }
                      : undefined
                  }
                  onBoard={session.user ? (item) => void sendToBoard(item) : undefined}
                />
              </div>
            ))}
          </div>
        </section>

        {result && (
          <form
            className="panel flex flex-wrap items-center gap-2 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!query.trim()) return;
              void runSearch(query, true);
            }}
          >
            <label htmlFor="refine" className="label">
              Refine
            </label>
            <input
              id="refine"
              className="input flex-1"
              placeholder='e.g. “after 2023”, “simpler”, “more like this”, “only primary sources”'
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="submit" className="btn" disabled={loading}>
              Ask follow-up
            </button>
          </form>
        )}
      </div>

      {compare.length > 0 && (
        <ComparePanel
          sources={compare}
          onRemove={(id) => setCompare((current) => current.filter((item) => item.id !== id))}
          onClose={() => setCompare([])}
        />
      )}

      {saveFor && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/70 p-4" role="dialog" aria-modal="true" aria-label="Save to collection">
          <div className="panel w-full max-w-md p-4">
            <h2 className="text-sm font-semibold">Save “{saveFor.title.slice(0, 70)}”</h2>
            <p className="mt-1 text-[11px] text-mute">Collections are encrypted at rest with AES-256-GCM per-user data keys.</p>
            <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto scroll-thin">
              {(collections ?? []).map((collection) => (
                <button key={collection.id} type="button" className="btn w-full justify-start px-2 py-1.5 text-xs" disabled={saveBusy} onClick={() => void saveToCollection(collection.id)}>
                  {collection.name}
                </button>
              ))}
              {collections && collections.length === 0 && <p className="text-[12px] text-ink-500">No collections yet — create one below.</p>}
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const input = new FormData(event.currentTarget).get("name");
                if (typeof input === "string") void createCollectionAndSave(input);
              }}
            >
              <input name="name" className="input" placeholder="New collection name" maxLength={120} />
              <button type="submit" className="btn" disabled={saveBusy}>
                Create
              </button>
            </form>
            <div className="mt-3 flex justify-end">
              <button type="button" className="btn btn-ghost text-xs" onClick={() => setSaveFor(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
