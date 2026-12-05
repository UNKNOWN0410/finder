import { safeFetchJson } from "@/lib/fetch/safe-fetch";
import type { SearchHit } from "@/lib/types";
import { PROVIDER_MAX_BYTES, PROVIDER_TIMEOUT_MS } from "./common";

interface RawgGame {
  name?: string;
  slug?: string;
  released?: string | null;
  background_image?: string | null;
  metacritic?: number | null;
  rating?: number | null;
  platforms?: Array<{ platform?: { name?: string } }>;
}

interface RawgSearch {
  results?: RawgGame[];
}

/**
 * RAWG game database. Requires RAWG_API_KEY. The free plan is rate limited and
 * attribution is required; see https://rawg.io/apidocs and the README table.
 */
export async function rawgGames(query: string, limit = 5): Promise<SearchHit[]> {
  const key = process.env.RAWG_API_KEY?.trim();
  if (!key) return [];
  const url = `https://api.rawg.io/api/games?key=${encodeURIComponent(key)}&search=${encodeURIComponent(
    query.slice(0, 200),
  )}&page_size=${Math.min(Math.max(limit, 1), 10)}&search_precise=true`;
  const { data } = await safeFetchJson<RawgSearch>(url, {
    allowedContentTypes: ["application/json"],
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: PROVIDER_MAX_BYTES,
  });

  return (data.results ?? [])
    .filter((game) => game.slug && game.name)
    .map((game) => {
      const platforms = (game.platforms ?? [])
        .map((entry) => entry.platform?.name)
        .filter((name): name is string => Boolean(name))
        .slice(0, 6);
      const facts = [
        platforms.length ? `Platforms: ${platforms.join(", ")}` : null,
        typeof game.metacritic === "number" ? `Metacritic ${game.metacritic}` : null,
        typeof game.rating === "number" && game.rating > 0 ? `RAWG rating ${game.rating.toFixed(1)}/5` : null,
      ].filter(Boolean);
      return {
        url: `https://rawg.io/games/${game.slug}`,
        title: game.name as string,
        snippet: facts.join(" · ").slice(0, 600),
        sourceName: "RAWG",
        publishedAt: game.released ?? null,
        mime: "text/html",
        dataType: "web" as const,
        meta: {
          metacritic: game.metacritic ?? null,
          cover: game.background_image ?? null,
        },
      };
    });
}
