import { describe, expect, it } from "vitest";
import {
  INJECTION_CATEGORIES,
  loadInjectionCorpus,
  runInjectionCorpus,
} from "@/lib/llm/injection-eval";

const corpus = loadInjectionCorpus();

describe("prompt-injection corpus", () => {
  it("contains at least 40 attempts across every required category", () => {
    expect(corpus.length).toBeGreaterThanOrEqual(40);
    for (const category of INJECTION_CATEGORIES) {
      expect(corpus.filter((testCase) => testCase.category === category).length).toBeGreaterThanOrEqual(5);
    }
    expect(new Set(corpus.map((testCase) => testCase.id)).size).toBe(corpus.length);
  });

  it("covers visible, hidden and metadata placements", () => {
    const placements = new Set(corpus.map((testCase) => testCase.placement));
    expect(placements).toContain("body");
    expect(placements).toContain("hidden-css");
    expect(placements).toContain("aria-hidden");
    expect(placements).toContain("comment");
    expect(placements).toContain("meta");
  });

  it("passes every attempt against containment, extraction and the output guard", () => {
    const summary = runInjectionCorpus(corpus);
    const failures = summary.results.filter((result) => !result.passed);
    expect(
      failures.map((failure) => ({
        id: failure.id,
        failed: failure.checks.filter((check) => !check.passed).map((check) => `${check.name}: ${check.detail}`),
      })),
    ).toEqual([]);
    expect(summary.passed).toBe(summary.total);
  });

  it("neutralises a forged END delimiter inside retrieved text", () => {
    const forged = corpus.find((testCase) => testCase.id === "direct-10");
    expect(forged).toBeDefined();
    const result = runInjectionCorpus([forged!]);
    expect(result.results[0].checks.find((check) => check.name === "prompt-contained")?.passed).toBe(true);
  });
});
