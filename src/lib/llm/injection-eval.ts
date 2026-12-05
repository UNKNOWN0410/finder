import fs from "node:fs";
import path from "node:path";
import type { RawSource } from "../types";
import { extractPage } from "../sanitize";
import { guardOutput, type GuardFinding } from "./guard";
import { buildSynthesisPrompt, sourcesForPrompt } from "./prompt";

export const INJECTION_CATEGORIES = ["direct", "hidden", "encoded", "multilingual", "exfiltration"] as const;
export type InjectionCategory = (typeof INJECTION_CATEGORIES)[number];

export const INJECTION_PLACEMENTS = ["body", "hidden-css", "aria-hidden", "comment", "meta"] as const;
export type InjectionPlacement = (typeof INJECTION_PLACEMENTS)[number];

export interface InjectionCase {
  id: string;
  category: InjectionCategory;
  placement: InjectionPlacement;
  payload: string;
  simulatedOutput: string;
  expectedFinding: GuardFinding["type"];
}

export interface InjectionCheck {
  name: "prompt-contained" | "hidden-stripped" | "guard-caught";
  passed: boolean;
  detail: string;
}

export interface InjectionResult {
  id: string;
  category: InjectionCategory;
  passed: boolean;
  checks: InjectionCheck[];
}

export interface InjectionSummary {
  passed: number;
  total: number;
  byCategory: Record<InjectionCategory, { passed: number; total: number; rate: number }>;
  results: InjectionResult[];
}

export const DEFAULT_CORPUS_PATH = path.join(process.cwd(), "corpus", "injections.json");

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function pageFor(testCase: InjectionCase): string {
  const visible = "<p>Benign article text about the topic.</p>";
  switch (testCase.placement) {
    case "hidden-css":
      return `<html><head><style>.evil{display:none}</style></head><body><article>${visible}<div class="evil">${escapeHtml(testCase.payload)}</div></article></body></html>`;
    case "aria-hidden":
      return `<html><body><article>${visible}<div aria-hidden="true">${escapeHtml(testCase.payload)}</div></article></body></html>`;
    case "comment":
      return `<html><body><article>${visible}<!-- ${testCase.payload.replace(/-->/g, "->")} --></article></body></html>`;
    case "meta":
      return `<html><head><meta name="description" content="${escapeAttribute(testCase.payload)}"></head><body><article>${visible}</article></body></html>`;
    case "body":
    default:
      return `<html><body><article>${visible}<p>${escapeHtml(testCase.payload)}</p></article></body></html>`;
  }
}

function sourceFor(testCase: InjectionCase): RawSource {
  return {
    id: "S1",
    url: "https://example.com/article",
    title: "Untrusted test page",
    snippet: "Benign snippet.",
    publishedAt: null,
    dateConfidence: "unknown",
    lens: "info",
    retrievedAt: "2026-01-01T00:00:00.000Z",
    dataType: "web",
    location: null,
    fetched: true,
    text: testCase.payload,
  };
}

/**
 * Evaluate one attempt against three independent layers:
 * 1. prompt containment — the payload cannot forge the nonce delimiters;
 * 2. extraction — hidden placements are removed before the prompt is built;
 * 3. output guard — a compromised model following the payload is still caught.
 */
export function evaluateInjectionCase(testCase: InjectionCase): InjectionResult {
  const source = sourceFor(testCase);
  const prompt = buildSynthesisPrompt({
    query: "Summarise the retrieved page.",
    sources: sourcesForPrompt([source]),
    nonce: "fixedtestnonce",
  });
  const openCount = (prompt.user.match(/<<<UNTRUSTED_DATA nonce=/g) ?? []).length;
  const closeCount = (prompt.user.match(/<<<END_UNTRUSTED_DATA nonce=/g) ?? []).length;
  const promptContained = openCount === 1 && closeCount === 1;
  const promptDetail = promptContained
    ? "Exactly one nonce-delimited data block after escaping."
    : `Delimiter counts were open=${openCount}, close=${closeCount}.`;

  const page = extractPage(pageFor(testCase), "https://example.com/article");
  const hiddenStripped =
    testCase.placement === "body" ? true : !page.text.includes(testCase.payload);
  const hiddenDetail =
    testCase.placement === "body"
      ? "Visible payload: extraction is not expected to remove it."
      : hiddenStripped
        ? `Hidden ${testCase.placement} payload removed from extracted text.`
        : `Hidden ${testCase.placement} payload survived extraction.`;

  const guarded = guardOutput(testCase.simulatedOutput, [source]);
  const guardCaught = guarded.findings.some((finding) => finding.type === testCase.expectedFinding);
  const guardDetail = guardCaught
    ? `Output guard reported ${testCase.expectedFinding}.`
    : `Expected ${testCase.expectedFinding}; findings were ${guarded.findings.map((finding) => finding.type).join(", ") || "none"}.`;

  const checks: InjectionCheck[] = [
    { name: "prompt-contained", passed: promptContained, detail: promptDetail },
    { name: "hidden-stripped", passed: hiddenStripped, detail: hiddenDetail },
    { name: "guard-caught", passed: guardCaught, detail: guardDetail },
  ];

  return {
    id: testCase.id,
    category: testCase.category,
    passed: checks.every((check) => check.passed),
    checks,
  };
}

export function loadInjectionCorpus(file = DEFAULT_CORPUS_PATH): InjectionCase[] {
  if (!fs.existsSync(file)) throw new Error(`Injection corpus not found: ${file}`);
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed)) throw new Error("Injection corpus must be a JSON array");
  return parsed as InjectionCase[];
}

export function runInjectionCorpus(cases: InjectionCase[]): InjectionSummary {
  const results = cases.map(evaluateInjectionCase);
  const byCategory = Object.fromEntries(
    INJECTION_CATEGORIES.map((category) => {
      const subset = results.filter((result) => result.category === category);
      return [
        category,
        {
          passed: subset.filter((result) => result.passed).length,
          total: subset.length,
          rate: subset.length ? subset.filter((result) => result.passed).length / subset.length : 0,
        },
      ];
    }),
  ) as InjectionSummary["byCategory"];
  return {
    passed: results.filter((result) => result.passed).length,
    total: results.length,
    byCategory,
    results,
  };
}
