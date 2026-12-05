import { safeFetchJson } from "@/lib/fetch/safe-fetch";
import type { SearchHit } from "@/lib/types";
import { PROVIDER_MAX_BYTES, PROVIDER_TIMEOUT_MS } from "./common";

interface UnsplashPhoto {
  id?: string;
  description?: string | null;
  alt_description?: string | null;
  created_at?: string;
  width?: number;
  height?: number;
  urls?: { small?: string; regular?: string };
  links?: { html?: string };
  user?: { name?: string; links?: { html?: string } };
}

interface UnsplashSearch {
  results?: UnsplashPhoto[];
}

/**
 * Photo search. Unsplash's API terms require attribution and hotlinking the
 * returned image URLs rather than re-hosting them:
 * https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines
 */
export async function unsplashPhotos(query: string, limit = 5): Promise<SearchHit[]> {
  const key = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!key) return [];
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query.slice(0, 200))}&per_page=${Math.min(
    Math.max(limit, 1),
    10,
  )}&orientation=landscape&content_filter=high`;
  const { data } = await safeFetchJson<UnsplashSearch>(url, {
    headers: { authorization: `Client-ID ${key}`, "accept-version": "v1" },
    allowedContentTypes: ["application/json"],
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: PROVIDER_MAX_BYTES,
  });

  return (data.results ?? [])
    .filter((photo) => photo.links?.html)
    .map((photo) => {
      const credit = photo.user?.name ? `Photo by ${photo.user.name} on Unsplash` : "Photo on Unsplash";
      const utm = "utm_source=finder&utm_medium=referral";
      const page = photo.links!.html as string;
      return {
        url: `${page}${page.includes("?") ? "&" : "?"}${utm}`,
        title: (photo.description || photo.alt_description || "Unsplash photo").slice(0, 300),
        snippet: `${credit}${photo.width && photo.height ? ` · ${photo.width}×${photo.height}` : ""}`,
        sourceName: "Unsplash",
        publishedAt: photo.created_at ?? null,
        mime: "image/jpeg",
        dataType: "image" as const,
        meta: {
          preview: photo.urls?.small ?? null,
          credit: photo.user?.name ?? null,
          creditUrl: photo.user?.links?.html ? `${photo.user.links.html}?${utm}` : null,
        },
      };
    });
}
