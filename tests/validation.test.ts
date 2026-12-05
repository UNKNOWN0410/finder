import { describe, expect, it } from "vitest";
import {
  boardCreateSchema,
  boardShareSchema,
  budgetSchema,
  collectionItemSchema,
  extensionItemSchema,
  paletteSchema,
  receiptCreateSchema,
  receiptVerifySchema,
  searchSchema,
  stockSymbolSchema,
  weightsSchema,
} from "@/lib/validation";
import { DEFAULT_WEIGHTS } from "@/lib/types";

describe("search input", () => {
  it("applies safe defaults", () => {
    const parsed = searchSchema.parse({ query: "  climate science  " });
    expect(parsed.query).toBe("climate science");
    expect(parsed.mode).toBe("auto");
    expect(parsed.lenses).toEqual([]);
    expect(parsed.filters).toEqual([]);
    expect(parsed.weights).toEqual(DEFAULT_WEIGHTS);
    expect(parsed.budget).toEqual({ maxPages: 12, maxSummaries: 6 });
    expect(parsed.conversation).toEqual([]);
  });

  it("rejects short, long and missing queries", () => {
    expect(searchSchema.safeParse({ query: "a" }).success).toBe(false);
    expect(searchSchema.safeParse({ query: "x".repeat(501) }).success).toBe(false);
    expect(searchSchema.safeParse({}).success).toBe(false);
  });

  it("limits lenses to three and validates lens ids", () => {
    expect(
      searchSchema.safeParse({ query: "test", lenses: ["info", "news", "coding", "games"] }).success,
    ).toBe(false);
    expect(searchSchema.safeParse({ query: "test", lenses: ["not-a-lens"] }).success).toBe(false);
    expect(searchSchema.safeParse({ query: "test", lenses: ["info", "news"] }).success).toBe(true);
  });

  it("requires a lens in manual mode", () => {
    const result = searchSchema.safeParse({ query: "test", mode: "manual", lenses: [] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["lenses"]);
    }
  });

  it("bounds filters, weights and budgets", () => {
    expect(searchSchema.safeParse({ query: "test", filters: ["web", "pdf", "image", "dataset", "code", "video", "web"] }).success).toBe(false);
    expect(weightsSchema.safeParse({ tier: 1.1, freshness: 0, corroboration: 0, spam: 0 }).success).toBe(false);
    expect(budgetSchema.safeParse({ maxPages: 0, maxSummaries: 1 }).success).toBe(false);
    expect(budgetSchema.safeParse({ maxPages: 25, maxSummaries: 1 }).success).toBe(false);
    expect(budgetSchema.safeParse({ maxPages: 24, maxSummaries: 12 }).success).toBe(true);
  });

  it("caps the conversation window", () => {
    const conversation = Array.from({ length: 7 }, () => ({ role: "user" as const, content: "hi" }));
    expect(searchSchema.safeParse({ query: "test", conversation }).success).toBe(false);
  });
});

describe("receipt input", () => {
  it("requires a plausible search id", () => {
    expect(receiptCreateSchema.safeParse({ searchId: "short" }).success).toBe(false);
    expect(receiptCreateSchema.safeParse({ searchId: "cmw5d6xwc00189u1ot590fe3k" }).success).toBe(true);
  });

  it("caps verification batches and requires a payload", () => {
    const receipt = { seq: 1, payload: "{}", signature: "x".repeat(88), hash: "a".repeat(64), prevHash: "GENESIS" };
    expect(receiptVerifySchema.safeParse({ receipts: [receipt] }).success).toBe(true);
    expect(receiptVerifySchema.safeParse({ receipts: [] }).success).toBe(false);
    expect(
      receiptVerifySchema.safeParse({ receipts: Array.from({ length: 51 }, (_, index) => ({ ...receipt, seq: index + 1 })) })
        .success,
    ).toBe(false);
  });
});

describe("board and lens input", () => {
  it("validates share roles", () => {
    expect(boardShareSchema.safeParse({ email: "a@example.com", role: "editor" }).success).toBe(true);
    expect(boardShareSchema.safeParse({ email: "a@example.com", role: "owner" }).success).toBe(false);
    expect(boardShareSchema.safeParse({ email: "not-an-email", role: "viewer" }).success).toBe(false);
  });

  it("accepts a board with a default name", () => {
    const parsed = boardCreateSchema.parse({});
    expect(parsed.name).toBe("Untitled board");
  });

  it("validates palette URLs and extension items", () => {
    expect(paletteSchema.safeParse({ url: "https://example.com/a.jpg" }).success).toBe(true);
    expect(paletteSchema.safeParse({ url: "javascript:alert(1)" }).success).toBe(false);
    expect(extensionItemSchema.safeParse({ url: "https://example.com", title: "Example" }).success).toBe(true);
    expect(extensionItemSchema.safeParse({ url: "not-a-url", title: "Example" }).success).toBe(false);
  });

  it("normalises ticker symbols", () => {
    expect(stockSymbolSchema.parse(" aapl ")).toBe("AAPL");
    expect(stockSymbolSchema.safeParse("TOOLONG").success).toBe(false);
    expect(stockSymbolSchema.safeParse("A1").success).toBe(false);
  });

  it("requires a known lens on saved collection items", () => {
    const item = {
      url: "https://example.com",
      title: "Example",
      lens: "info",
      trustScore: 55,
      publishedAt: null,
    };
    expect(collectionItemSchema.safeParse(item).success).toBe(true);
    expect(collectionItemSchema.safeParse({ ...item, lens: "unknown" }).success).toBe(false);
    expect(collectionItemSchema.safeParse({ ...item, trustScore: 101 }).success).toBe(false);
  });
});
