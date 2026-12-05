import * as cheerio from "cheerio";
import type { DateConfidence, LocationConfidence, SourceLocation } from "./types";

const ZERO_WIDTH_AND_BIDI =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u180E\u00AD]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const UNICODE_TAGS = /[\u{E0000}-\u{E007F}]/gu;

/** Remove invisible formatting characters and control characters. */
export function sanitizeText(input: string): string {
  return input
    .replace(CONTROL_CHARS, "")
    .replace(ZERO_WIDTH_AND_BIDI, "")
    .replace(UNICODE_TAGS, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const HIDING_DECLARATION =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?\s*(?:!important)?(?:;|$)|font-size\s*:\s*0|text-indent\s*:\s*-\d{3,}|(?:left|top)\s*:\s*-\d{3,}|clip\s*:\s*rect\(\s*0|height\s*:\s*0\s*;\s*overflow\s*:\s*hidden)/i;

function styleHides(style: string): boolean {
  const normalized = style.toLowerCase().replace(/\s+/g, " ").trim();
  return HIDING_DECLARATION.test(normalized);
}

function extractHiddenSelectors(css: string): string[] {
  const selectors = new Set<string>();
  const ruleRegex = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = ruleRegex.exec(css))) {
    if (!HIDING_DECLARATION.test(match[2])) continue;
    for (const raw of match[1].split(",")) {
      const selector = raw.trim();
      // Only simple selectors, and never the document root.
      if (!/^[.#]?[A-Za-z][A-Za-z0-9_-]*$/.test(selector)) continue;
      if (["body", "html", "main", "article"].includes(selector.toLowerCase())) continue;
      selectors.add(selector);
    }
  }
  return [...selectors];
}

export interface ExtractedPage {
  title: string;
  description: string;
  text: string;
  publishedAt: string | null;
  dateConfidence: DateConfidence;
  location: SourceLocation | null;
  links: string[];
  hiddenRemoved: number;
  truncated: boolean;
}

export function extractPage(html: string, pageUrl?: string, maxChars = 12_000): ExtractedPage {
  const $ = cheerio.load(html);
  let hiddenRemoved = 0;
  const countAndRemove = (selector: string) => {
    const found = $(selector);
    hiddenRemoved += found.length;
    found.remove();
  };

  const title =
    sanitizeText(
      $('meta[property="og:title"]').attr("content") ??
        $('meta[name="twitter:title"]').attr("content") ??
        $("title").first().text() ??
        "",
    ) || "Untitled source";
  const description = sanitizeText(
    $('meta[name="description"]').attr("content") ??
      $('meta[property="og:description"]').attr("content") ??
      "",
  ).slice(0, 500);

  const cssText = $("style")
    .map((_, el) => $(el).text())
    .get()
    .join("\n");
  const hiddenSelectors = extractHiddenSelectors(cssText);

  const publishedRaw =
    $('meta[property="article:published_time"]').attr("content") ??
    $('meta[name="date"]').attr("content") ??
    $('meta[name="pubdate"]').attr("content") ??
    $('meta[itemprop="datePublished"]').attr("content") ??
    $("time[datetime]").first().attr("datetime") ??
    null;
  const publishedAt = validatePublishedDate(publishedRaw);

  const location = extractMetadataLocation($);

  const links: string[] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href) return;
    try {
      links.push(new URL(href, pageUrl).toString());
    } catch {
      // ignore malformed links
    }
  });

  countAndRemove(
    "script, style, noscript, template, iframe, object, embed, svg, canvas, form, input, button, select, textarea, link, meta",
  );
  countAndRemove("[hidden], [aria-hidden='true'], [aria-hidden='1']");
  countAndRemove("[style*='display:none'], [style*='display: none'], [style*='visibility:hidden'], [style*='visibility: hidden']");
  for (const selector of hiddenSelectors) countAndRemove(selector);

  $("*").each((_, el) => {
    const node = el as unknown as { type?: string; attribs?: Record<string, string> };
    if (node.type === "comment") {
      $(el).remove();
      return;
    }
    const style = node.attribs?.style;
    if (style && styleHides(style)) {
      hiddenRemoved++;
      $(el).remove();
    }
  });

  $("*")
    .contents()
    .filter((_, el) => (el as unknown as { type?: string }).type === "comment")
    .remove();

  const main = $("article").first().length
    ? $("article").first()
    : $("main").first().length
      ? $("main").first()
      : $("body");

  let text = sanitizeText(main.text());
  const truncated = text.length > maxChars;
  if (truncated) text = `${text.slice(0, maxChars)}…`;

  return {
    title: title.slice(0, 300),
    description,
    text,
    publishedAt,
    dateConfidence: publishedAt ? "metadata-derived" : "unknown",
    location,
    links,
    hiddenRemoved,
    truncated,
  };
}

export function validatePublishedDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  const now = Date.now();
  const min = Date.UTC(1990, 0, 1);
  if (ts < min || ts > now + 2 * 86_400_000) return null;
  return new Date(ts).toISOString();
}

export function extractMetadataLocation($: cheerio.CheerioAPI): SourceLocation | null {
  const place =
    $('meta[name="geo.placename"]').attr("content") ??
    $('meta[property="og:locality"]').attr("content") ??
    $('meta[name="placename"]').attr("content") ??
    null;
  const position =
    $('meta[name="geo.position"]').attr("content") ??
    $('meta[property="place:location:latitude"]').attr("content") ??
    null;
  const latRaw = $('meta[property="place:location:latitude"]').attr("content");
  const lonRaw = $('meta[property="place:location:longitude"]').attr("content");
  if (!place && !position && !(latRaw && lonRaw)) return null;

  let lat: number | undefined;
  let lon: number | undefined;
  if (latRaw && lonRaw) {
    lat = Number(latRaw);
    lon = Number(lonRaw);
  } else if (position && position.includes(";")) {
    const [a, b] = position.split(";").map(Number);
    lat = a;
    lon = b;
  }
  if (lat !== undefined && (!Number.isFinite(lat) || Math.abs(lat) > 90)) lat = undefined;
  if (lon !== undefined && (!Number.isFinite(lon) || Math.abs(lon) > 180)) lon = undefined;

  return {
    label: sanitizeText(place ?? "Location stated in page metadata").slice(0, 120),
    kind: "publisher",
    confidence: "metadata-derived",
    lat,
    lon,
    note: "Publisher/testimonial location from page metadata — estimated, not necessarily the event location.",
  };
}

/** Conservative, gazetteer-based event location extraction. Never guesses. */
const GAZETTEER: Array<{ label: string; lat: number; lon: number; aliases: string[] }> = [
  { label: "Geneva, Switzerland", lat: 46.2044, lon: 6.1432, aliases: ["geneva"] },
  { label: "London, United Kingdom", lat: 51.5072, lon: -0.1276, aliases: ["london"] },
  { label: "Paris, France", lat: 48.8566, lon: 2.3522, aliases: ["paris"] },
  { label: "Washington, D.C., USA", lat: 38.9072, lon: -77.0369, aliases: ["washington", "washington dc", "washington, d.c."] },
  { label: "New York, USA", lat: 40.7128, lon: -74.006, aliases: ["new york"] },
  { label: "San Francisco, USA", lat: 37.7749, lon: -122.4194, aliases: ["san francisco"] },
  { label: "Tokyo, Japan", lat: 35.6762, lon: 139.6503, aliases: ["tokyo"] },
  { label: "Nairobi, Kenya", lat: -1.2921, lon: 36.8219, aliases: ["nairobi"] },
  { label: "New Delhi, India", lat: 28.6139, lon: 77.209, aliases: ["new delhi", "delhi"] },
  { label: "Brussels, Belgium", lat: 50.8503, lon: 4.3517, aliases: ["brussels"] },
];

export function extractEventLocation(text: string): SourceLocation | null {
  const normalized = ` ${sanitizeText(text).toLowerCase().replace(/\s+/g, " ")} `;
  for (const place of GAZETTEER) {
    for (const alias of place.aliases) {
      const patterns = [
        new RegExp(`\\b(?:held|took place|conference|summit|meeting|event|workshop|protest|rally)\\b[^.]{0,60}\\bin ${alias}\\b`, "i"),
        new RegExp(`\\b${alias}\\b[^.]{0,30}\\b(?:conference|summit|meeting|event|workshop|protest|rally)\\b`, "i"),
      ];
      if (patterns.some((p) => p.test(normalized))) {
        return {
          label: place.label,
          kind: "event",
          confidence: "metadata-derived",
          lat: place.lat,
          lon: place.lon,
          note: "Pattern extracted from page text — verify against the source.",
        };
      }
    }
  }
  return null;
}

/** Map of publisher headquarters used for an explicitly estimated label. */
const PUBLISHER_LOCATIONS: Record<string, { label: string; lat: number; lon: number }> = {
  "ipcc.ch": { label: "Geneva, Switzerland", lat: 46.2044, lon: 6.1432 },
  "who.int": { label: "Geneva, Switzerland", lat: 46.2044, lon: 6.1432 },
  "nasa.gov": { label: "Washington, D.C., USA", lat: 38.9072, lon: -77.0369 },
  "noaa.gov": { label: "Silver Spring, Maryland, USA", lat: 38.9907, lon: -77.0261 },
  "nist.gov": { label: "Gaithersburg, Maryland, USA", lat: 39.1434, lon: -77.2014 },
  "arxiv.org": { label: "Ithaca, New York, USA", lat: 42.444, lon: -76.5019 },
  "reuters.com": { label: "London, United Kingdom", lat: 51.5072, lon: -0.1276 },
  "bbc.co.uk": { label: "London, United Kingdom", lat: 51.5072, lon: -0.1276 },
  "npr.org": { label: "Washington, D.C., USA", lat: 38.9072, lon: -77.0369 },
  "theguardian.com": { label: "London, United Kingdom", lat: 51.5072, lon: -0.1276 },
  "ourworldindata.org": { label: "Oxford, United Kingdom", lat: 51.752, lon: -1.2577 },
};

export function publisherLocation(hostname: string): SourceLocation | null {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  for (const [domain, place] of Object.entries(PUBLISHER_LOCATIONS)) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      return {
        label: place.label,
        kind: "publisher",
        confidence: "metadata-derived",
        lat: place.lat,
        lon: place.lon,
        note: "Publisher location (estimated from the domain), not necessarily where the reported event occurred.",
      };
    }
  }
  return null;
}

export function locationLabel(location: SourceLocation | null): string {
  if (!location) return "unknown";
  return `${location.label} · ${location.kind === "publisher" ? "publisher (estimated)" : "event (extracted from text)"}`;
}

export function dateLabel(iso: string | null, confidence: DateConfidence): string {
  if (!iso) return `unknown (${confidence})`;
  const d = new Date(iso);
  const formatted = Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 10);
  return `${formatted} (${confidence})`;
}

export type { LocationConfidence };
