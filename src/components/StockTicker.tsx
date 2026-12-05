"use client";

import { useEffect, useMemo, useState } from "react";

interface Quote {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  asOf: string;
  delayed: boolean;
  delayLabel: string;
  source: string;
  demo: boolean;
  note: string;
}

interface Trade {
  symbol: string;
  price: number;
  timestamp: string;
  volume?: number;
}

const STOP_TICKERS = new Set([
  "A", "I", "AI", "API", "CSS", "CSV", "CEO", "CFO", "GPU", "HTML", "HTTP", "HTTPS",
  "JSON", "LLM", "PDF", "RSS", "SQL", "SSE", "UI", "URL", "UX", "USD", "EUR", "GBP",
  "WHAT", "WHY", "HOW", "THE", "AND", "FOR", "NEW", "TOP", "VS", "IPO", "ETF",
]);

/** Pull likely tickers from a query without inventing a company mapping. */
export function tickersFromQuery(query: string): string[] {
  const matches = query.match(/\$?[A-Z]{1,5}\b/g) ?? [];
  const unique = new Set<string>();
  for (const raw of matches) {
    const symbol = raw.replace(/^\$/, "");
    if (!STOP_TICKERS.has(symbol)) unique.add(symbol);
  }
  return [...unique].slice(0, 4);
}

export function StockTicker({ query }: { query: string }) {
  const symbols = useMemo(() => tickersFromQuery(query), [query]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [trades, setTrades] = useState<Record<string, Trade>>({});
  const [status, setStatus] = useState<"connecting" | "live" | "error">("connecting");

  useEffect(() => {
    if (!symbols.length) return;
    setQuotes({});
    setTrades({});
    setStatus("connecting");
    const source = new EventSource(`/api/stocks/stream?symbols=${encodeURIComponent(symbols.join(","))}`);
    source.addEventListener("meta", () => setStatus("live"));
    source.addEventListener("quotes", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as { quotes: Quote[] };
        setQuotes((current) => {
          const next = { ...current };
          for (const quote of data.quotes) next[quote.symbol] = quote;
          return next;
        });
        setStatus("live");
      } catch {
        setStatus("error");
      }
    });
    source.addEventListener("trades", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as { trades: Trade[] };
        setTrades((current) => {
          const next = { ...current };
          for (const trade of data.trades) next[trade.symbol] = trade;
          return next;
        });
      } catch {
        // A malformed tick must not break the stream.
      }
    });
    source.onerror = () => setStatus("error");
    return () => source.close();
  }, [symbols]);

  if (!symbols.length) return null;

  const note = Object.values(quotes)[0]?.note ?? "Quotes are informational only and are not financial advice.";

  return (
    <section className="panel p-4" aria-label="Delayed stock quotes">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-sm font-semibold text-paper">Quotes</h2>
        <span className="text-[10px] uppercase tracking-wide text-ember">Delayed · informational</span>
        <span className="ml-auto text-[10px] text-ink-500">
          {status === "live" ? "stream connected" : status === "error" ? "stream unavailable — showing last values" : "connecting…"}
        </span>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {symbols.map((symbol) => {
          const quote = quotes[symbol];
          const trade = trades[symbol];
          const price = trade?.price ?? quote?.price;
          const direction = quote ? (quote.change > 0 ? "text-acid" : quote.change < 0 ? "text-rose" : "text-mute") : "text-mute";
          return (
            <div key={symbol} className="rounded-xl border border-ink-700/70 bg-ink-950/50 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[12px] font-semibold text-paper">{symbol}</span>
                <span className="text-[10px] text-ink-500">{trade ? "last trade" : quote?.source ?? "waiting"}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-lg text-paper">
                  {typeof price === "number" ? `$${price.toFixed(2)}` : "—"}
                </span>
                {quote && (
                  <span className={`font-mono text-[11px] ${direction}`}>
                    {quote.change >= 0 ? "+" : ""}
                    {quote.change.toFixed(2)} ({quote.changePercent >= 0 ? "+" : ""}
                    {quote.changePercent.toFixed(2)}%)
                  </span>
                )}
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-ink-500">
                {trade ? `Trade ${new Date(trade.timestamp).toISOString()}` : quote?.delayLabel ?? "Waiting for the provider."}
              </p>
            </div>
          );
        })}
      </div>

      <p className="mt-3 border-t border-ink-800 pt-2 text-[10px] leading-relaxed text-ink-500">{note}</p>
    </section>
  );
}
