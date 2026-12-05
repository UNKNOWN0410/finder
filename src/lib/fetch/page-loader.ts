import type { CachedPage, CacheStore } from "../cache";
import { detectDataType } from "../trust";
import { extractEventLocation, extractPage, publisherLocation, validatePublishedDate } from "../sanitize";
import { normalizeUrl, truncate } from "../url";
import { SafeFetchError, safeFetch, safeFetchText } from "../fetch/safe-fetch";
import { isPathAllowed, parseRobots, type RobotsRules } from "../fetch/robots";

export interface PageAuditEvent {
  type: "fetch.allowed" | "fetch.blocked" | "fetch.skipped" | "fetch.robots";
  url: string;
  detail: string;
  ip?: string;
}

export interface PageLoader {
  load(url: string): Promise<CachedPage>;
}

interface RobotsEntry {
  rules: RobotsRules;
  expiresAt: number;
}

const SKIP_TYPES = new Set(["pdf", "image", "video", "dataset"]);

export class SafePageLoader implements PageLoader {
  private cache?: CacheStore;
  private audit?: (event: PageAuditEvent) => void | Promise<void>;
  private robots = new Map<string, RobotsEntry>();
  private fetchPage: typeof safeFetch;

  constructor(options: {
    cache?: CacheStore;
    audit?: (event: PageAuditEvent) => void | Promise<void>;
    fetchPage?: typeof safeFetch;
  } = {}) {
    this.cache = options.cache;
    this.audit = options.audit;
    this.fetchPage = options.fetchPage ?? safeFetch;
  }

  private emit(event: PageAuditEvent) {
    try {
      void this.audit?.(event);
    } catch {
      // audit must never break fetching
    }
  }

  private async robotsFor(origin: string): Promise<RobotsRules> {
    const cached = this.robots.get(origin);
    if (cached && cached.expiresAt > Date.now()) return cached.rules;
    let rules: RobotsRules = { allow: [], disallow: [], source: "none" };
    try {
      const response = await safeFetchText(`${origin}/robots.txt`, {
        timeoutMs: 3000,
        maxBytes: 64 * 1024,
        maxRedirects: 2,
        allowedContentTypes: ["text/plain", "text/html", "application/xhtml+xml"],
      });
      if (response.status >= 200 && response.status < 300 && response.contentType.startsWith("text/plain")) {
        rules = parseRobots(response.text, "FinderBot");
      }
      this.emit({ type: "fetch.robots", url: `${origin}/robots.txt`, detail: `HTTP ${response.status}; rules=${rules.source}` });
    } catch (error) {
      const code = error instanceof SafeFetchError ? error.code : "NETWORK";
      rules = { allow: [], disallow: [], source: "none" };
      this.emit({ type: "fetch.robots", url: `${origin}/robots.txt`, detail: `unavailable (${code}); treating as allow` });
    }
    this.robots.set(origin, { rules, expiresAt: Date.now() + 6 * 3600_000 });
    return rules;
  }

  async load(rawUrl: string): Promise<CachedPage> {
    const url = normalizeUrl(rawUrl) ?? rawUrl;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, note: "Invalid URL" };
    }

    const dataType = detectDataType(url);
    if (SKIP_TYPES.has(dataType)) {
      this.emit({
        type: "fetch.skipped",
        url,
        detail: `${dataType} not auto-fetched during search; provider snippet used`,
      });
      return {
        ok: false,
        note:
          dataType === "pdf"
            ? "PDF not auto-parsed during search. Upload it in Documents to extract text in the isolated worker."
            : `${dataType} content not fetched during search; link out or use the provider snippet.`,
      };
    }

    if (this.cache) {
      const cached = await this.cache.getPage(url);
      if (cached) return cached;
    }

    const robots = await this.robotsFor(parsed.origin);
    if (!isPathAllowed(robots, `${parsed.pathname}${parsed.search}`)) {
      this.emit({
        type: "fetch.skipped",
        url,
        detail: "robots.txt disallows this path for FinderBot",
      });
      return { ok: false, note: "robots.txt disallows fetching this path; showing provider snippet only." };
    }

    try {
      const response = await this.fetchPage(url, {
        timeoutMs: 8000,
        maxBytes: 1.5 * 1024 * 1024,
        maxRedirects: 5,
        allowedContentTypes: ["text/html", "application/xhtml+xml", "text/plain", "application/json"],
        onEvent: (event) => {
          if (!event.allowed) {
            this.emit({
              type: "fetch.blocked",
              url: event.url,
              detail: event.reason ?? "blocked",
              ip: event.ip,
            });
          } else if (event.phase === "response") {
            this.emit({
              type: "fetch.allowed",
              url: event.url,
              detail: `HTTP ${event.status ?? "?"}`,
              ip: event.ip,
            });
          }
        },
      });

      if (response.status >= 400) {
        return { ok: false, status: response.status, note: `Origin returned HTTP ${response.status}` };
      }

      const contentType = response.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
      if (contentType === "application/json") {
        const text = truncate(response.body.toString("utf8"), 12_000);
        const result: CachedPage = {
          ok: true,
          status: response.status,
          title: parsed.hostname,
          text,
          publishedAt: null,
          dateConfidence: "unknown",
          location: publisherLocation(parsed.hostname),
          contentType,
        };
        await this.cache?.setPage(url, result, 3600);
        return result;
      }

      if (contentType === "text/plain") {
        const text = truncate(response.body.toString("utf8"), 12_000);
        const result: CachedPage = {
          ok: true,
          status: response.status,
          title: parsed.hostname,
          text,
          publishedAt: null,
          dateConfidence: "unknown",
          location: publisherLocation(parsed.hostname),
          contentType,
        };
        await this.cache?.setPage(url, result, 3600);
        return result;
      }

      const html = response.body.toString("utf8");
      const extracted = extractPage(html, response.finalUrl);
      const eventLocation = extractEventLocation(extracted.text);
      const publishedAt = validatePublishedDate(extracted.publishedAt);
      const result: CachedPage = {
        ok: Boolean(extracted.text),
        status: response.status,
        title: extracted.title,
        text: extracted.text,
        publishedAt,
        dateConfidence: publishedAt ? "metadata-derived" : "unknown",
        location: eventLocation ?? extracted.location ?? publisherLocation(parsed.hostname),
        contentType,
        note: extracted.text
          ? extracted.hiddenRemoved
            ? `Removed ${extracted.hiddenRemoved} hidden element(s) before analysis`
            : undefined
          : "No readable text extracted",
      };
      if (this.cache && result.ok) await this.cache.setPage(url, result, 86_400);
      return result;
    } catch (error) {
      if (error instanceof SafeFetchError) {
        return {
          ok: false,
          note: `Fetch blocked or failed: ${error.code} — ${truncate(error.message, 200)}`,
        };
      }
      return { ok: false, note: "Fetch failed" };
    }
  }
}
