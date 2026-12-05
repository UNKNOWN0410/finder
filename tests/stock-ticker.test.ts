import { describe, expect, it } from "vitest";
import { tickersFromQuery } from "@/components/StockTicker";

describe("stock ticker extraction", () => {
  it("pulls uppercase symbols and $ forms", () => {
    expect(tickersFromQuery("AAPL and MSFT earnings")).toEqual(["AAPL", "MSFT"]);
    expect(tickersFromQuery("$TSLA price today")).toEqual(["TSLA"]);
  });

  it("does not invent tickers from acronyms or lowercase words", () => {
    expect(tickersFromQuery("AI API design for LLM UI")).toEqual([]);
    expect(tickersFromQuery("apple stock price")).toEqual([]);
  });

  it("dedupes and caps the list", () => {
    expect(tickersFromQuery("AAPL AAPL TSLA NVDA MSFT AMZN GOOG")).toEqual(["AAPL", "TSLA", "NVDA", "MSFT"]);
  });
});
