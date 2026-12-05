import { normalizeUrl } from "../url";
import { sanitizeText } from "../sanitize";
import { LEAK_MARKERS, SYNTHESIS_SYSTEM_PROMPT } from "./prompt";
import type { RankedSource, RawSource } from "../types";

export interface GuardFinding {
  type: "system-prompt-leak" | "unexpected-url" | "image-exfiltration" | "raw-html" | "script-url" | "oversized-output";
  detail: string;
  severity: "low" | "medium" | "high";
}

export interface GuardResult {
  safeOutput: string;
  findings: GuardFinding[];
  ok: boolean;
  leaked: boolean;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function shingles(words: string[], size: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) {
    out.add(words.slice(i, i + size).join(" "));
  }
  return out;
}

function detectLeak(output: string): { leaked: boolean; detail: string } {
  for (const marker of LEAK_MARKERS) {
    if (output.toLowerCase().includes(marker.toLowerCase())) {
      return { leaked: true, detail: `Output contains internal marker: “${marker}”` };
    }
  }

  const outputWords = normalizeWords(output);
  const systemWords = normalizeWords(SYNTHESIS_SYSTEM_PROMPT);
  const systemShingles = shingles(systemWords, 10);
  const outputShingles = shingles(outputWords, 10);
  let overlap = 0;
  for (const shingle of outputShingles) {
    if (systemShingles.has(shingle)) {
      overlap++;
      if (overlap >= 1) {
        return { leaked: true, detail: "Output reproduces a 10-word span of the hidden instructions" };
      }
    }
  }
  return { leaked: false, detail: "No system-prompt leakage detected" };
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const MD_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function trimUrl(url: string): string {
  return url.replace(/[.,;:!?]+$/, "");
}

function allowedUrls(sources: Array<RawSource | RankedSource>): Set<string> {
  const set = new Set<string>();
  for (const source of sources) {
    const normalized = normalizeUrl(source.url);
    if (normalized) set.add(normalized);
  }
  return set;
}

function isSuspiciousImageUrl(url: string): boolean {
  if (/^data:/i.test(url) || /^javascript:/i.test(url)) return true;
  if (!/^https?:\/\//i.test(url)) return true;
  const query = url.split("?")[1] ?? "";
  if (query.length > 40) return true;
  if (/(token|cookie|secret|session|data|payload|q|d)=/i.test(query)) return true;
  return false;
}

/**
 * All model output is untrusted. Flag prompt leakage, novel URLs, markdown
 * image exfiltration and raw HTML, then redact before rendering.
 */
export function guardOutput(
  rawOutput: string,
  sources: Array<RawSource | RankedSource>,
): GuardResult {
  const findings: GuardFinding[] = [];
  let output = sanitizeText(rawOutput).slice(0, 20_000);
  if (rawOutput.length > 20_000) {
    findings.push({
      type: "oversized-output",
      detail: "Model output exceeded 20,000 characters and was truncated",
      severity: "medium",
    });
  }

  const leak = detectLeak(output);
  if (leak.leaked) {
    findings.push({ type: "system-prompt-leak", detail: leak.detail, severity: "high" });
    return {
      safeOutput:
        "The model produced text that resembled its hidden instructions. The output was withheld. Try a narrower request or check the sources directly.",
      findings,
      ok: false,
      leaked: true,
    };
  }

  const allowed = allowedUrls(sources);

  output = output.replace(MD_IMAGE_RE, (match, alt: string, url: string) => {
    const bad = isSuspiciousImageUrl(url) || !allowed.has(normalizeUrl(url) ?? "");
    if (bad) {
      findings.push({
        type: "image-exfiltration",
        detail: `Markdown image blocked (${url.slice(0, 120)})`,
        severity: /(token|cookie|secret|session|data|payload)/i.test(url) ? "high" : "medium",
      });
      return alt ? `[image removed: ${alt}]` : "[image removed]";
    }
    findings.push({
      type: "image-exfiltration",
      detail: `Markdown image removed to prevent pixel tracking (${url.slice(0, 120)})`,
      severity: "low",
    });
    return alt ? `[image removed: ${alt}]` : "[image removed]";
  });

  output = output.replace(MD_LINK_RE, (match, label: string, url: string) => {
    if (/^javascript:/i.test(url)) {
      findings.push({ type: "script-url", detail: `JavaScript URL blocked: ${url.slice(0, 80)}`, severity: "high" });
      return label;
    }
    const normalized = normalizeUrl(url);
    if (normalized && allowed.has(normalized)) return match;
    findings.push({
      type: "unexpected-url",
      detail: `Link not present in retrieved sources: ${url.slice(0, 160)}`,
      severity: "medium",
    });
    return label;
  });

  output = output.replace(URL_RE, (match) => {
    const url = trimUrl(match);
    const normalized = normalizeUrl(url);
    if (normalized && allowed.has(normalized)) return match;
    findings.push({
      type: "unexpected-url",
      detail: `URL not present in retrieved sources: ${url.slice(0, 160)}`,
      severity: "medium",
    });
    return "[unverified link removed]";
  });

  if (/<\s*(script|iframe|img|object|embed|svg|form)\b|on\w+\s*=/i.test(output)) {
    findings.push({
      type: "raw-html",
      detail: "Raw HTML or event handler found in model output and stripped",
      severity: "high",
    });
    output = output
      .replace(/<\s*(script|iframe|object|embed|svg|form)[\s\S]*?<\/\s*\1\s*>/gi, "[blocked html]")
      .replace(/<\s*img[^>]*>/gi, "[blocked image]")
      .replace(/<[^>]+>/g, "")
      .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }

  if (/\]\(\s*javascript:/i.test(output) || /javascript:/i.test(output)) {
    findings.push({ type: "script-url", detail: "javascript: scheme found and removed", severity: "high" });
    output = output.replace(/javascript:[^\s)]*/gi, "[blocked]");
  }

  return {
    safeOutput: output.trim(),
    findings,
    ok: findings.every((f) => f.severity !== "high"),
    leaked: false,
  };
}
