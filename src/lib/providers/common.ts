import type { SearchHit } from "@/lib/types";

/** Keep first-seen order, drop duplicate URLs, cap the total. */
export function mergeHits(primary: SearchHit[], secondary: SearchHit[], limit = 12): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const hit of [...primary, ...secondary]) {
    if (!hit.url || seen.has(hit.url)) continue;
    seen.add(hit.url);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "on", "at", "by", "for", "from", "with", "about",
  "and", "or", "not", "this", "that", "these", "those", "it", "its",
  "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "best", "good", "vs", "versus", "please", "find", "show", "me",
]);

export function tokenizeQuery(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9+#.]+/)
        .map((token) => token.replace(/^[.+#]+|[.+#]+$/g, ""))
        .filter((token) => token.length >= 2 && !STOP_WORDS.has(token)),
    ),
  ].slice(0, 8);
}

export const PROVIDER_TIMEOUT_MS = 7_000;
export const PROVIDER_MAX_BYTES = 512 * 1024;
