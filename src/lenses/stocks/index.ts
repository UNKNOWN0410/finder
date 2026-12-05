import type { Lens } from "@/lib/types";

const MARKET_HOSTS =
  /(^|\.)(sec\.gov|finnhub\.io|nasdaq\.com|nyse\.com|investor\.apple\.com|sec\.gov)$/i;

export const stocksLens: Lens = {
  id: "stocks",
  name: "Stocks",
  tagline: "Quotes and filings — delayed",
  accent: "#34d399",
  routerDescription:
    "Markets: tickers, share prices, market capitalisation, earnings, filings and company investor relations. Informational only, never financial advice.",
  cardComponent: "stocks-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 0.5,
  async sources(ctx) {
    return ctx.search(ctx.query, { limit: 12 });
  },
  rank(source) {
    try {
      if (MARKET_HOSTS.test(new URL(source.url).hostname)) {
        return { delta: 0.04, reason: "Primary market or filing source" };
      }
    } catch {
      // ignore
    }
    return {};
  },
};
