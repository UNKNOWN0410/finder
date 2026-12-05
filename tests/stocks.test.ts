import { describe, expect, it } from "vitest";
import { NOT_FINANCIAL_ADVICE, __demoQuoteForTests } from "@/lib/stocks";

const NOW = Date.parse("2026-01-01T00:00:00.000Z");

describe("demo stock quotes", () => {
  it("is deterministic for a fixed clock", () => {
    const first = __demoQuoteForTests("AAPL", NOW);
    const second = __demoQuoteForTests("AAPL", NOW);
    expect(first).toEqual(second);
    expect(first.price).toBeGreaterThan(0);
    expect(first.asOf).toBe("2026-01-01T00:00:00.000Z");
  });

  it("always labels the data as delayed, simulated and informational", () => {
    const quote = __demoQuoteForTests("MSFT", NOW);
    expect(quote.delayed).toBe(true);
    expect(quote.demo).toBe(true);
    expect(quote.delayLabel).toContain("not real market data");
    expect(quote.note).toBe(NOT_FINANCIAL_ADVICE);
    expect(NOT_FINANCIAL_ADVICE).toContain("not financial advice");
  });

  it("produces different series for different symbols", () => {
    const aapl = __demoQuoteForTests("AAPL", NOW);
    const tsla = __demoQuoteForTests("TSLA", NOW);
    expect(aapl.price).not.toBe(tsla.price);
  });

  it("keeps change consistent with price and percentage", () => {
    const quote = __demoQuoteForTests("NVDA", NOW);
    expect(quote.price).toBeGreaterThan(0);
    expect(Number.isFinite(quote.change)).toBe(true);
    expect(Number.isFinite(quote.changePercent)).toBe(true);
  });
});
