import type { Lens } from "@/lib/types";
import { newsApiArticles, rssItems } from "@/lib/providers/news";
import { mergeHits } from "@/lib/providers/common";

const NEWS_HOSTS =
  /(^|\.)(reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com|npr\.org|theguardian\.com|ft\.com|economist\.com|nytimes\.com|washingtonpost\.com|wsj\.com)$/i;

export const newsLens: Lens = {
  id: "news",
  name: "News",
  tagline: "Recent reporting, clustered",
  accent: "#fbbf24",
  routerDescription:
    "Current events and recent reporting: breaking news, politics, world affairs, policy and story-level corroboration.",
  cardComponent: "news-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 5,
  async sources(ctx) {
    const [web, api, rss] = await Promise.allSettled([
      ctx.search(ctx.query, { limit: ctx.limit }),
      newsApiArticles(ctx.query, 6),
      rssItems(ctx.query, 6),
    ]);
    return mergeHits(
      web.status === "fulfilled" ? web.value : [],
      [
        ...(api.status === "fulfilled" ? api.value : []),
        ...(rss.status === "fulfilled" ? rss.value : []),
      ],
      ctx.limit,
    );
  },
  rank(source) {
    try {
      if (NEWS_HOSTS.test(new URL(source.url).hostname)) {
        return { delta: 0.03, reason: "Established newsroom" };
      }
    } catch {
      // ignore
    }
    return {};
  },
};
