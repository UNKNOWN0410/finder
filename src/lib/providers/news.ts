import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { safeFetchJson, safeFetchText } from "@/lib/fetch/safe-fetch";
import type { SearchHit } from "@/lib/types";
import { PROVIDER_MAX_BYTES, PROVIDER_TIMEOUT_MS, tokenizeQuery } from "./common";

interface NewsApiArticle {
  title?: string | null;
  url?: string | null;
  description?: string | null;
  publishedAt?: string | null;
  source?: { name?: string | null };
}

interface NewsApiResponse {
  status?: string;
  articles?: NewsApiArticle[];
}

/**
 * NewsAPI.org. The free developer plan is for development and testing, is
 * delayed, and is not licensed for production traffic — see the README terms
 * table before enabling it on a live site.
 */
export async function newsApiArticles(query: string, limit = 6): Promise<SearchHit[]> {
  const key = process.env.NEWS_API_KEY?.trim();
  if (!key) return [];
  const url = `https://newsapi.org/v2/everything?q=${encodeURIComponent(
    query.slice(0, 200),
  )}&language=en&sortBy=publishedAt&pageSize=${Math.min(Math.max(limit, 1), 10)}`;
  const { data } = await safeFetchJson<NewsApiResponse>(url, {
    headers: { "x-api-key": key },
    allowedContentTypes: ["application/json"],
    timeoutMs: PROVIDER_TIMEOUT_MS,
    maxBytes: PROVIDER_MAX_BYTES,
  });

  return (data.articles ?? [])
    .filter((article) => article.url && article.title && article.title !== "[Removed]")
    .map((article) => ({
      url: article.url as string,
      title: article.title as string,
      snippet: (article.description ?? "").slice(0, 600),
      sourceName: article.source?.name ?? "NewsAPI",
      publishedAt: article.publishedAt ?? null,
      mime: "text/html",
      dataType: "web" as const,
    }));
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record["#text"] === "string") return record["#text"];
    if (typeof record.__cdata === "string") return record.__cdata;
  }
  return "";
}

function linkOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const candidate = linkOf(entry);
      if (candidate) return candidate;
    }
    return "";
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record["@_href"] === "string") return record["@_href"];
    if (typeof record["#text"] === "string") return record["#text"];
  }
  return "";
}

function stripHtml(value: string): string {
  if (!value) return "";
  return cheerio.load(`<div>${value}</div>`)("div").first().text().replace(/\s+/g, " ").trim();
}

interface FeedItem {
  title?: unknown;
  link?: unknown;
  description?: unknown;
  summary?: unknown;
  content?: unknown;
  pubDate?: unknown;
  published?: unknown;
  updated?: unknown;
}

/** Parse RSS 2.0 or Atom into normalised hits. Pure — used by tests. */
export function parseFeed(xml: string, feedName: string, limit = 6): SearchHit[] {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  let doc: Record<string, any>;
  try {
    doc = parser.parse(xml) as Record<string, any>;
  } catch {
    return [];
  }
  const rawItems: FeedItem[] = [];
  const rssItems = doc?.rss?.channel?.item;
  if (Array.isArray(rssItems)) rawItems.push(...rssItems);
  else if (rssItems && typeof rssItems === "object") rawItems.push(rssItems);
  const atomEntries = doc?.feed?.entry;
  if (Array.isArray(atomEntries)) rawItems.push(...atomEntries);
  else if (atomEntries && typeof atomEntries === "object") rawItems.push(atomEntries);

  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    const url = linkOf(item.link).trim();
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const title = stripHtml(textOf(item.title));
    if (!title) continue;
    const body = stripHtml(textOf(item.description) || textOf(item.summary) || textOf(item.content));
    const published = textOf(item.pubDate) || textOf(item.published) || textOf(item.updated) || null;
    seen.add(url);
    hits.push({
      url,
      title: title.slice(0, 300),
      snippet: body.slice(0, 600),
      sourceName: feedName,
      publishedAt: published,
      mime: "text/html",
      dataType: "web",
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * Optional RSS fallback. Configure NEWS_RSS_URLS as a comma-separated list of
 * feeds. Items are keyword-filtered against the query, newest first when dates
 * parse. Feeds are fetched through the SSRF-safe fetcher like any other URL.
 */
export async function rssItems(query: string, limit = 6): Promise<SearchHit[]> {
  const feeds = (process.env.NEWS_RSS_URLS ?? "")
    .split(",")
    .map((feed) => feed.trim())
    .filter((feed) => /^https?:\/\//i.test(feed))
    .slice(0, 4);
  if (!feeds.length) return [];

  const tokens = tokenizeQuery(query);
  const results = await Promise.allSettled(
    feeds.map(async (feed) => {
      const { text } = await safeFetchText(feed, {
        allowedContentTypes: ["application/rss+xml", "application/atom+xml", "application/xml", "text/xml"],
        timeoutMs: PROVIDER_TIMEOUT_MS,
        maxBytes: PROVIDER_MAX_BYTES,
      });
      const host = new URL(feed).hostname;
      return parseFeed(text, host, limit * 2);
    }),
  );

  const hits = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const filtered = tokens.length
    ? hits.filter((hit) => {
        const haystack = `${hit.title} ${hit.snippet}`.toLowerCase();
        return tokens.some((token) => haystack.includes(token));
      })
    : hits;

  return filtered
    .sort((a, b) => {
      const at = a.publishedAt ? Date.parse(a.publishedAt) : 0;
      const bt = b.publishedAt ? Date.parse(b.publishedAt) : 0;
      return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
    })
    .slice(0, limit);
}
