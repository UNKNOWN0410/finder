import { describe, expect, it } from "vitest";
import { refillBucket } from "@/lib/rate-limit";
import { QueryBudget } from "@/lib/budget";

describe("token bucket", () => {
  it("consumes a token when available", () => {
    const result = refillBucket({ tokens: 2, refilledAt: 0 }, 10, 60, 0);
    expect(result.allowed).toBe(true);
    expect(result.tokens).toBe(1);
  });

  it("refuses and reports a retry delay when empty", () => {
    const result = refillBucket({ tokens: 0, refilledAt: 0 }, 10, 60, 0);
    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(6);
  });

  it("refills at the configured rate and caps at capacity", () => {
    const refilled = refillBucket({ tokens: 0, refilledAt: 0 }, 10, 60, 6000);
    expect(refilled.allowed).toBe(true);
    expect(refilled.tokens).toBeCloseTo(0, 5);

    const capped = refillBucket({ tokens: 9, refilledAt: 0 }, 10, 60, 600_000);
    expect(capped.tokens).toBe(9);
  });

  it("never refills from a clock that moves backwards", () => {
    const result = refillBucket({ tokens: 1, refilledAt: 1000 }, 10, 60, 500);
    expect(result.allowed).toBe(true);
    expect(result.tokens).toBe(0);
  });
});

describe("per-query budget", () => {
  it("caps page fetches and counts skipped work", () => {
    const budget = new QueryBudget({ maxPages: 2, maxSummaries: 1 });
    expect(budget.tryFetch()).toBe(true);
    expect(budget.tryFetch()).toBe(true);
    expect(budget.tryFetch()).toBe(false);
    expect(budget.snapshot()).toEqual({
      pagesUsed: 2,
      summariesUsed: 0,
      pagesSkipped: 1,
      summariesSkipped: 0,
    });
  });

  it("allows summaries to be disabled entirely", () => {
    const budget = new QueryBudget({ maxPages: 1, maxSummaries: 0 });
    expect(budget.trySummarize()).toBe(false);
    expect(budget.snapshot().summariesSkipped).toBe(1);
  });

  it("clamps configuration to the supported range", () => {
    const budget = new QueryBudget({ maxPages: 999, maxSummaries: -4 });
    expect(budget.config).toEqual({ maxPages: 24, maxSummaries: 0 });
  });
});
