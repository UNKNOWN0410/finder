import type { LensId, SearchHit } from "../types";
import { detectDataType } from "../trust";
import { FIXTURES } from "./fixtures";
import type { SearchOptions, SearchProvider } from "./types";

const STOP = new Set([
  "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "the", "and", "for", "with", "from", "into", "about", "does", "did", "are",
  "is", "was", "were", "can", "could", "should", "would", "you", "your", "our",
  "best", "latest", "today", "please", "give", "tell", "explain", "find",
  "in", "on", "of", "to", "it", "its", "this", "that", "these", "those", "as",
  "at", "by", "or", "an", "be", "been", "has", "have", "had", "not", "but",
  "work", "works", "working", "app", "apps", "application", "applications",
]);

function tokens(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s.-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
}

/**
 * Word-boundary-ish match. Short tokens must match a whole word ("rag" must not
 * match "storage"); tokens of 4+ chars may prefix-match ("inject" → "injection").
 */
function mentions(textWords: string[], token: string): boolean {
  return textWords.some((word) => {
    if (word === token) return true;
    if (token.length >= 4) return word.startsWith(token) || (word.length >= 4 && token.startsWith(word));
    return false;
  });
}

export class MockSearchProvider implements SearchProvider {
  name = "mock" as const;
  live = false;

  async search(query: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
    const qTokens = tokens(query);
    const lens = opts.lens;
    const scored = FIXTURES.map((fixture) => {
      const titleWords = words(`${fixture.title} ${fixture.sourceName}`);
      const snippetWords = words(fixture.snippet);
      let score = fixture.providerScore * 0.2;
      let matches = 0;
      let strong = false;
      for (const token of qTokens) {
        if (mentions(titleWords, token)) {
          score += 3;
          matches += 1;
          strong = true;
          continue;
        }
        if (fixture.topics.some((topic) => mentions(words(topic), token))) {
          score += 2;
          matches += 1;
          strong = true;
          continue;
        }
        if (mentions(snippetWords, token)) {
          score += 1;
          matches += 1;
        }
      }
      return { fixture, score, matches, strong };
    }).filter(({ fixture, matches, strong }) => {
      if (lens && !fixture.lensHints.includes(lens)) return false;
      if (!qTokens.length) return true;
      // A title/topic hit, or at least two independent snippet hits. One common
      // word in a snippet is not relevance.
      return strong || matches >= 2;
    });

    const deduped = new Map<string, SearchHit>();
    scored
      .sort((a, b) => b.score - a.score || b.fixture.providerScore - a.fixture.providerScore)
      .forEach(({ fixture, score }) => {
        if (deduped.has(fixture.url)) return;
        deduped.set(fixture.url, {
          url: fixture.url,
          title: fixture.title,
          snippet: fixture.snippet,
          sourceName: fixture.sourceName,
          publishedAt: fixture.publishedAt ?? null,
          mime: fixture.mime ?? null,
          dataType: fixture.dataType ?? detectDataType(fixture.url, fixture.mime),
          providerScore: Math.min(1, score / 10 + fixture.providerScore * 0.4),
        });
      });

    return [...deduped.values()].slice(0, opts.limit ?? 10);
  }
}

/** Stable lens-biased demo query. Keeps the mock provider honest about scope. */
export function lensQuery(lens: LensId, query: string): string {
  const prefixes: Record<LensId, string> = {
    info: "",
    documents: "report document",
    coding: "code api",
    design: "design image palette",
    games: "game",
    news: "news",
    stocks: "stock market",
  };
  return `${prefixes[lens]} ${query}`.trim();
}
