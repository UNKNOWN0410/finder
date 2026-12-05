import { createHash } from "node:crypto";
import { safeFetchJson } from "./fetch/safe-fetch";

export interface StockQuote {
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

export const NOT_FINANCIAL_ADVICE =
  "Quotes are informational only, may be delayed, and are not financial advice. Do not trade on this data.";

function demoQuote(symbol: string, now = Date.now()): StockQuote {
  const seed = createHash("sha256").update(symbol).digest();
  const base = 18 + (seed[0] / 255) * 480;
  const phase = now / 45_000 + seed[1] / 16;
  const wave = Math.sin(phase) * 0.018 + Math.sin(phase / 3.1) * 0.007;
  const price = base * (1 + wave);
  const change = price - base;
  return {
    symbol,
    price: Number(price.toFixed(2)),
    change: Number(change.toFixed(2)),
    changePercent: Number(((change / base) * 100).toFixed(2)),
    currency: "USD",
    asOf: new Date(now).toISOString(),
    delayed: true,
    delayLabel: "Simulated demo ticker — not real market data",
    source: "Finder demo provider",
    demo: true,
    note: NOT_FINANCIAL_ADVICE,
  };
}

interface FinnhubQuote {
  c?: number;
  d?: number;
  dp?: number;
  t?: number;
}

/** Real quotes through the SSRF-safe fetcher. Finnhub free tier is delayed. */
export async function fetchQuote(symbol: string): Promise<StockQuote> {
  const key = process.env.FINNHUB_API_KEY?.trim();
  if (!key) return demoQuote(symbol);
  const { data } = await safeFetchJson<FinnhubQuote>(
    `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}`,
    {
      allowedContentTypes: ["application/json"],
      timeoutMs: 7000,
      maxBytes: 64 * 1024,
      headers: { "X-Finnhub-Token": key },
    },
  );
  if (typeof data.c !== "number" || data.c <= 0) {
    return { ...demoQuote(symbol), delayLabel: "Quote unavailable — showing simulated value", demo: true };
  }
  return {
    symbol,
    price: Number(data.c.toFixed(2)),
    change: Number((data.d ?? 0).toFixed(2)),
    changePercent: Number((data.dp ?? 0).toFixed(2)),
    currency: "USD",
    asOf: new Date((data.t ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    delayed: true,
    delayLabel: "Delayed quote (provider free tier) — not live",
    source: "Finnhub",
    demo: false,
    note: NOT_FINANCIAL_ADVICE,
  };
}

// Exported for tests only; deterministic for a fixed clock.
export const __demoQuoteForTests = demoQuote;
