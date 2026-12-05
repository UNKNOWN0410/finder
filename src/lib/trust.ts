import { createHash } from "node:crypto";
import type {
  DataType,
  LensId,
  RankBreakdown,
  RankReason,
  RankWeights,
  RankedSource,
  RawSource,
} from "./types";

const DAY_MS = 86_400_000;

export const LENS_HALF_LIFE_DAYS: Record<LensId, number> = {
  info: 365,
  documents: 730,
  coding: 365,
  design: 365,
  games: 120,
  news: 5,
  stocks: 0.5,
};

export interface DomainTier {
  value: number;
  label: string;
  reason: string;
}

const TIER_1 = [
  "gov",
  "mil",
  "int",
  "who.int",
  "un.org",
  "europa.eu",
  "nist.gov",
  "nasa.gov",
  "noaa.gov",
  "ipcc.ch",
  "cisa.gov",
  "ncbi.nlm.nih.gov",
  "nih.gov",
  "cdc.gov",
  "sec.gov",
];
const TIER_2 = [
  "edu",
  "ac.uk",
  "arxiv.org",
  "nature.com",
  "science.org",
  "sciencedirect.com",
  "springer.com",
  "ieee.org",
  "acm.org",
  "pubmed.ncbi.nlm.nih.gov",
  "nejm.org",
  "thelancet.com",
  "reuters.com",
  "apnews.com",
  "bbc.co.uk",
  "bbc.com",
  "npr.org",
  "theguardian.com",
  "ft.com",
  "economist.com",
  "wikipedia.org",
  "ourworldindata.org",
  "github.com",
  "gitlab.com",
  "stackoverflow.com",
  "developer.mozilla.org",
  "nextjs.org",
  "nodejs.org",
  "npmjs.com",
  "pypi.org",
  "docs.python.org",
  "anthropic.com",
];
const TIER_3 = [
  "medium.com",
  "substack.com",
  "dev.to",
  "hashnode.dev",
  "towardsdatascience.com",
  "hackernoon.com",
  "techcrunch.com",
  "theverge.com",
  "wired.com",
  "arstechnica.com",
  "npmjs.org",
];
const TIER_4 = [
  "reddit.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "pinterest.com",
  "quora.com",
  "youtube.com",
  "youtu.be",
];
const SHORTENERS = [
  "bit.ly",
  "t.co",
  "tinyurl.com",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "cutt.ly",
  "rb.gy",
  "shorturl.at",
];

const SPAM_PHRASES = [
  "you won't believe",
  "shocking",
  "miracle cure",
  "secret trick",
  "buy now",
  "click here",
  "100% guaranteed",
  "doctors hate",
  "get rich quick",
  "one weird trick",
  "best price",
  "limited time offer",
  "act now",
  "exposed",
];

/** Registrable domain approximation without a full public-suffix list. */
export function getRegistrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host.includes(":")) return host;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const twoLevel = new Set([
    "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au",
    "co.jp", "or.jp", "ne.jp", "com.br", "com.cn", "gov.cn", "co.in",
    "co.nz", "co.za", "com.mx", "com.tr", "com.sg", "com.hk",
  ]);
  const lastTwo = parts.slice(-2).join(".");
  if (twoLevel.has(lastTwo)) return parts.slice(-3).join(".");
  return lastTwo;
}

export function tierForHost(hostname: string): DomainTier {
  const host = hostname.toLowerCase();
  const bare = host.replace(/^www\./, "");
  const ends = (suffix: string) => bare === suffix || bare.endsWith(`.${suffix}`);

  if (SHORTENERS.some(ends)) {
    return { value: 0.15, label: "T4 · link shortener", reason: "Opaque redirect destination" };
  }
  if (TIER_1.some(ends)) {
    return { value: 1, label: "T1 · institutional / primary", reason: "Government, intergovernmental, or standards body" };
  }
  if (TIER_2.some(ends)) {
    return { value: 0.82, label: "T2 · established / peer-reviewed", reason: "Established publisher, university, repository, or reference work" };
  }
  if (TIER_3.some(ends)) {
    return { value: 0.55, label: "T3 · professional / blog", reason: "Professional or community publication without formal review" };
  }
  if (TIER_4.some(ends)) {
    return { value: 0.25, label: "T4 · user-generated", reason: "User-generated platform with limited editorial control" };
  }
  if (bare.endsWith(".edu")) {
    return { value: 0.8, label: "T2 · academic", reason: "Educational institution" };
  }
  return { value: 0.5, label: "T3 · unknown", reason: "No reputation signal for this domain" };
}

export function detectDataType(url: string, mime?: string | null): DataType {
  const path = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return url.toLowerCase();
    }
  })();
  const host = (() => {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const m = (mime ?? "").toLowerCase();

  if (m.includes("pdf") || path.endsWith(".pdf")) return "pdf";
  if (
    m.startsWith("image/") ||
    /\.(png|jpe?g|gif|webp|avif|svg|tiff?)$/.test(path)
  ) {
    return "image";
  }
  if (
    m.includes("csv") ||
    m.includes("json") ||
    m.includes("parquet") ||
    /\.(csv|tsv|parquet|json|ndjson|xlsx?)$/.test(path) ||
    /ourworldindata|data\.|dataset/.test(host + path)
  ) {
    return "dataset";
  }
  if (
    /github\.com|gitlab\.com|npmjs\.com|pypi\.org/.test(host) ||
    /\.(git|patch|diff)$/.test(path)
  ) {
    return "code";
  }
  if (
    /youtube\.com|youtu\.be|vimeo\.com|ted\.com/.test(host) ||
    /\.(mp4|webm|mov)$/.test(path)
  ) {
    return "video";
  }
  return "web";
}

export function clamp(n: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : 0));
}

export function normalizeWeights(weights: RankWeights): RankWeights {
  const clean: RankWeights = {
    tier: clamp(weights.tier),
    freshness: clamp(weights.freshness),
    corroboration: clamp(weights.corroboration),
    spam: clamp(weights.spam),
  };
  const sum = clean.tier + clean.freshness + clean.corroboration;
  if (sum <= 0) {
    return { tier: 1 / 3, freshness: 1 / 3, corroboration: 1 / 3, spam: 0.15 };
  }
  return {
    tier: clean.tier / sum,
    freshness: clean.freshness / sum,
    corroboration: clean.corroboration / sum,
    spam: clean.spam,
  };
}

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "for", "with",
  "is", "are", "was", "were", "be", "been", "being", "at", "by", "from", "as",
  "it", "its", "this", "that", "these", "those", "how", "what", "why", "when",
  "where", "who", "which", "new", "vs", "versus", "your", "our", "we", "you",
]);

export function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function jaccard(a: string[], b: string[]): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let intersection = 0;
  for (const t of sa) if (sb.has(t)) intersection++;
  return intersection / (sa.size + sb.size - intersection);
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export interface ClusterInfo {
  clusterId: string;
  clusterSize: number;
  distinctDomains: number;
  duplicates: string[];
  value: number;
}

/**
 * Cluster syndicated/duplicate stories before counting corroboration.
 * Duplicates on the same domain never increase corroboration.
 */
export function clusterSources(sources: RawSource[]): Map<string, ClusterInfo> {
  const clusters: Array<{
    id: string;
    members: RawSource[];
    titles: string[];
    contentHashes: Set<string>;
  }> = [];

  for (const source of sources) {
    const tokens = titleTokens(source.title);
    const contentHash = source.contentHash ?? hashText(source.text ?? source.snippet ?? "");
    let target = clusters.find((c) => {
      if (c.contentHashes.has(contentHash)) return true;
      if (tokens.length < 3) return false;
      return c.titles.some((t) => jaccard(tokens, titleTokens(t)) >= 0.62);
    });
    if (!target) {
      target = {
        id: `C${clusters.length + 1}`,
        members: [],
        titles: [],
        contentHashes: new Set(),
      };
      clusters.push(target);
    }
    target.members.push(source);
    target.titles.push(source.title);
    target.contentHashes.add(contentHash);
  }

  const result = new Map<string, ClusterInfo>();
  for (const cluster of clusters) {
    const domains = new Set<string>();
    const urlCounts = new Map<string, number>();
    for (const member of cluster.members) {
      let host = "";
      try {
        host = getRegistrableDomain(new URL(member.url).hostname);
      } catch {
        host = member.url;
      }
      domains.add(host);
      urlCounts.set(member.url, (urlCounts.get(member.url) ?? 0) + 1);
    }
    const distinctDomains = domains.size;
    const value =
      distinctDomains >= 4 ? 1 : distinctDomains === 3 ? 0.85 : distinctDomains === 2 ? 0.6 : 0.2;
    const duplicates = cluster.members
      .filter((m) => (urlCounts.get(m.url) ?? 0) > 1)
      .map((m) => m.url);
    for (const member of cluster.members) {
      result.set(member.url, {
        clusterId: cluster.id,
        clusterSize: cluster.members.length,
        distinctDomains,
        duplicates,
        value,
      });
    }
  }
  return result;
}

export function freshnessScore(
  publishedAt: string | null,
  lens: LensId,
  now: Date,
  overrideHalfLife?: number,
): { value: number; ageDays: number | null; halfLifeDays: number; reason: string } {
  const halfLifeDays = overrideHalfLife ?? LENS_HALF_LIFE_DAYS[lens];
  if (!publishedAt) {
    return { value: 0.45, ageDays: null, halfLifeDays, reason: "Publication date unknown — neutral freshness" };
  }
  const ts = Date.parse(publishedAt);
  if (!Number.isFinite(ts)) {
    return { value: 0.45, ageDays: null, halfLifeDays, reason: "Publication date unparseable — neutral freshness" };
  }
  const ageDays = (now.getTime() - ts) / DAY_MS;
  if (ageDays < -2) {
    return { value: 0.2, ageDays, halfLifeDays, reason: "Publication date is in the future — penalised" };
  }
  const age = Math.max(0, ageDays);
  const value = Math.pow(0.5, age / halfLifeDays);
  return {
    value,
    ageDays: Math.round(age * 10) / 10,
    halfLifeDays,
    reason:
      age < 1
        ? "Published within 24 hours"
        : `Published ${Math.round(age)} days ago (half-life ${halfLifeDays}d for this lens)`,
  };
}

export function spamScore(source: RawSource, corpus: RawSource[]): { value: number; flags: string[] } {
  const flags: string[] = [];
  let value = 0;
  let host = "";
  try {
    host = new URL(source.url).hostname.toLowerCase();
  } catch {
    flags.push("Malformed URL");
    value += 0.2;
  }
  if (SHORTENERS.some((s) => host === s || host.endsWith(`.${s}`))) {
    flags.push("URL shortener hides destination");
    value += 0.2;
  }
  if (host.includes("xn--")) {
    flags.push("Punycode hostname");
    value += 0.15;
  }
  const title = source.title.toLowerCase();
  const phrase = SPAM_PHRASES.find((p) => title.includes(p) || source.snippet.toLowerCase().includes(p));
  if (phrase) {
    flags.push(`Clickbait phrase: “${phrase}”`);
    value += 0.15;
  }
  const letters = source.title.replace(/[^A-Za-z]/g, "");
  const caps = source.title.replace(/[^A-Z]/g, "");
  if (letters.length >= 12 && caps.length / letters.length > 0.6) {
    flags.push("Mostly capitalised title");
    value += 0.08;
  }
  if (/[!?]{2,}/.test(source.title)) {
    flags.push("Repeated punctuation in title");
    value += 0.05;
  }
  const tokens = titleTokens(source.title);
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  if ([...counts.values()].some((c) => c >= 4)) {
    flags.push("Keyword stuffing");
    value += 0.1;
  }
  if (host) {
    const sameHost = corpus.filter((s) => {
      try {
        return getRegistrableDomain(new URL(s.url).hostname) === getRegistrableDomain(host);
      } catch {
        return false;
      }
    }).length;
    if (sameHost > 4) {
      flags.push("Many results from one domain (content-farm signal)");
      value += 0.08;
    }
  }
  return { value: Math.min(0.55, Math.round(value * 100) / 100), flags };
}

export function scoreSource(
  source: RawSource,
  corpus: RawSource[],
  weightsInput: RankWeights,
  now: Date,
  opts: { lensHalfLife?: number; lensDelta?: number } = {},
): RankBreakdown {
  const weights = normalizeWeights(weightsInput);
  const host = (() => {
    try {
      return new URL(source.url).hostname;
    } catch {
      return "";
    }
  })();
  const tier = tierForHost(host);
  const fresh = freshnessScore(source.publishedAt, source.lens, now, opts.lensHalfLife);
  const clusters = clusterSources(corpus);
  const cluster = clusters.get(source.url) ?? {
    clusterId: "C?",
    clusterSize: 1,
    distinctDomains: 1,
    duplicates: [],
    value: 0.2,
  };
  const spam = spamScore(source, corpus);

  const contributions = {
    tier: tier.value * weights.tier,
    freshness: fresh.value * weights.freshness,
    corroboration: cluster.value * weights.corroboration,
    spam: -(spam.value * weights.spam),
  };
  const raw =
    contributions.tier +
    contributions.freshness +
    contributions.corroboration +
    contributions.spam +
    (opts.lensDelta ?? 0);

  const reasons: RankReason[] = [
    {
      label: tier.label,
      detail: `${tier.reason}. Domain coefficient ${tier.value.toFixed(2)}.`,
      direction: tier.value >= 0.7 ? "up" : tier.value <= 0.3 ? "down" : "neutral",
    },
    {
      label: "Freshness",
      detail: fresh.reason,
      direction: fresh.value >= 0.6 ? "up" : fresh.value <= 0.35 ? "down" : "neutral",
    },
    {
      label: "Corroboration",
      detail:
        cluster.distinctDomains > 1
          ? `${cluster.distinctDomains} independent domains in this story cluster (${cluster.clusterSize} item${cluster.clusterSize === 1 ? "" : "s"}). Syndicated duplicates do not add credit.`
          : "Single independent domain — no corroboration yet.",
      direction: cluster.distinctDomains > 1 ? "up" : "neutral",
    },
  ];
  if (spam.flags.length) {
    reasons.push({ label: "Spam penalty", detail: spam.flags.join("; "), direction: "down" });
  }
  if (opts.lensDelta) {
    reasons.push({
      label: "Lens adjustment",
      detail: `Lens-specific adjustment of ${opts.lensDelta > 0 ? "+" : ""}${opts.lensDelta.toFixed(2)}.`,
      direction: opts.lensDelta > 0 ? "up" : "down",
    });
  }

  return {
    tier: { value: tier.value, label: tier.label, host },
    freshness: { value: fresh.value, ageDays: fresh.ageDays, halfLifeDays: fresh.halfLifeDays },
    corroboration: {
      value: cluster.value,
      clusterSize: cluster.clusterSize,
      distinctDomains: cluster.distinctDomains,
      clusterId: cluster.clusterId,
      duplicates: cluster.duplicates,
    },
    spam,
    weights,
    contributions,
    raw,
    score: Math.round(clamp(raw) * 100),
    reasons,
    formula:
      "score = 100 × clamp(tier·w_t + freshness·w_f + corroboration·w_c − spam·w_s + lensAdjustment)",
  };
}

export function rankSources(
  sources: RawSource[],
  weights: RankWeights,
  now: Date,
  lensAdjuster?: (source: RawSource) => { delta?: number; halfLifeDays?: number; reason?: string },
): RankedSource[] {
  return sources
    .map((source) => {
      const adjustment = lensAdjuster?.(source);
      const rank = scoreSource(source, sources, weights, now, {
        lensHalfLife: adjustment?.halfLifeDays,
        lensDelta: adjustment?.delta,
      });
      return {
        ...source,
        rank,
        lensAdjustment:
          adjustment?.reason && adjustment?.delta
            ? { delta: adjustment.delta, reason: adjustment.reason }
            : undefined,
      };
    })
    .sort((a, b) => b.rank.score - a.rank.score || a.title.localeCompare(b.title));
}

export function applyDataTypeFilter<T extends { dataType: DataType }>(sources: T[], filters: DataType[]): T[] {
  if (!filters.length) return sources;
  const set = new Set(filters);
  return sources.filter((s) => set.has(s.dataType));
}
