import type { Lens } from "@/lib/types";
import { rawgGames } from "@/lib/providers/rawg";
import { mergeHits } from "@/lib/providers/common";

export const gamesLens: Lens = {
  id: "games",
  name: "Games",
  tagline: "Titles, releases, platforms",
  accent: "#fb923c",
  routerDescription:
    "Video games: titles, release dates, platforms, genres, studios, reviews and game databases.",
  cardComponent: "games-card",
  defaultFilters: [],
  freshnessHalfLifeDays: 120,
  async sources(ctx) {
    const [web, games] = await Promise.allSettled([
      ctx.search(ctx.query, { limit: ctx.limit }),
      rawgGames(ctx.query, 5),
    ]);
    return mergeHits(
      games.status === "fulfilled" ? games.value : [],
      web.status === "fulfilled" ? web.value : [],
      ctx.limit,
    );
  },
  rank(source) {
    try {
      if (/(^|\.)rawg\.io$/i.test(new URL(source.url).hostname)) {
        return { delta: 0.02, reason: "Game database record" };
      }
    } catch {
      // ignore
    }
    return {};
  },
};
