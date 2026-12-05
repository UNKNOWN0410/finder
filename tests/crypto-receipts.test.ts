import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  decryptJson,
  decryptString,
  encryptJson,
  encryptString,
  resetCryptoForTests,
  sha256Hex,
  stableStringify,
} from "@/lib/crypto";
import {
  buildReceiptPayload,
  receiptKeyFingerprint,
  resetReceiptKeyForTests,
  signReceipt,
  verifyReceipt,
  verifyReceiptChain,
} from "@/lib/receipts";
import { rankSources } from "@/lib/trust";
import { DEFAULT_WEIGHTS, type RawSource, type SearchResponse } from "@/lib/types";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);

beforeAll(() => {
  process.env.DATA_ENCRYPTION_KEY = KEY_A;
  resetCryptoForTests();
  resetReceiptKeyForTests();
});

describe("encryption at rest", () => {
  it("round-trips strings and JSON with AES-256-GCM", () => {
    const cipher = encryptString("private collection name");
    expect(cipher.startsWith("v1.")).toBe(true);
    expect(cipher).not.toContain("private");
    expect(decryptString(cipher)).toBe("private collection name");

    const value = { title: "Saved source", tags: ["a", "b"] };
    expect(decryptJson<typeof value>(encryptJson(value))).toEqual(value);
  });

  it("rejects ciphertext tampering", () => {
    const parts = encryptString("tamper me").split(".");
    const bytes = Buffer.from(parts[3], "base64url");
    bytes[0] ^= 0xff;
    parts[3] = bytes.toString("base64url");
    expect(() => decryptString(parts.join("."))).toThrow();
  });

  it("rejects the wrong key and malformed payloads", () => {
    const cipher = encryptString("secret", Buffer.from(KEY_A, "hex"));
    expect(() => decryptString(cipher, Buffer.from(KEY_B, "hex"))).toThrow();
    expect(() => decryptString("v1.not-an-iv.tag.data")).toThrow();
    expect(() => decryptString("v2.a.b.c")).toThrow();
  });

  it("produces deterministic canonical JSON and hashes", () => {
    expect(stableStringify({ b: 1, a: { d: 4, c: 3 }, skip: undefined })).toBe('{"a":{"c":3,"d":4},"b":1}');
    expect(stableStringify([{ b: 1, a: 2 }])).toBe('[{"a":2,"b":1}]');
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("generates a key only in development, never in production", () => {
    const original = process.env.DATA_ENCRYPTION_KEY;
    delete process.env.DATA_ENCRYPTION_KEY;
    resetCryptoForTests();
    const previousEnv = process.env.NODE_ENV;
    vi.stubEnv("NODE_ENV", "production");
    expect(() => encryptString("x")).toThrow(/DATA_ENCRYPTION_KEY is required/);
    vi.stubEnv("NODE_ENV", previousEnv ?? "test");
    process.env.DATA_ENCRYPTION_KEY = original;
    resetCryptoForTests();
  });
});

const raw: RawSource = {
  id: "S1",
  url: "https://www.nist.gov/example",
  title: "Example source",
  snippet: "A short excerpt.",
  publishedAt: "2024-01-01",
  dateConfidence: "metadata-derived",
  lens: "info",
  retrievedAt: "2026-01-01T00:00:00.000Z",
  dataType: "web",
  location: { label: "Gaithersburg, Maryland, USA", kind: "publisher", confidence: "metadata-derived" },
  fetched: true,
  contentHash: "abc123",
};

function response(): SearchResponse {
  const [ranked] = rankSources([raw], DEFAULT_WEIGHTS, new Date("2026-01-01T00:00:00Z"));
  return {
    id: "cmw5d6xwc00189u1ot590fe3k",
    query: "test query",
    router: { lenses: [{ lens: "info", confidence: 1, reason: "test" }], mode: "auto", usedModel: false },
    sources: [ranked],
    synthesis: null,
    budget: { pagesUsed: 1, summariesUsed: 1, pagesSkipped: 0, summariesSkipped: 0 },
    warnings: [],
    cached: false,
    demoMode: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const USER = { id: "user_test", email: "person@example.com" };

describe("trust receipts", () => {
  it("signs a canonical payload that anyone can verify", () => {
    const payload = buildReceiptPayload(USER, response(), "GENESIS", new Date("2026-01-01T00:00:00Z"));
    expect(payload.app).toBe("Finder");
    expect(payload.previousHash).toBe("GENESIS");
    expect(payload.sources).toHaveLength(1);
    expect(payload.sources[0].trustScore).toBeGreaterThan(0);
    expect(payload.user.emailHash).toHaveLength(32);
    expect(JSON.stringify(payload)).not.toContain(USER.email);

    const record = signReceipt(payload, 1);
    const result = verifyReceipt(record);
    expect(result.valid).toBe(true);
    expect(result.reasons).toEqual([]);
    expect(receiptKeyFingerprint()).toHaveLength(22);
  });

  it("detects payload, hash and signature tampering", () => {
    const record = signReceipt(buildReceiptPayload(USER, response(), "GENESIS"), 1);

    const payload = JSON.parse(record.payload) as { sources: Array<{ title: string }> };
    payload.sources[0].title = "Altered title";
    const tamperedPayload = verifyReceipt({ ...record, payload: JSON.stringify(payload) });
    expect(tamperedPayload.valid).toBe(false);
    expect(tamperedPayload.reasons.length).toBeGreaterThan(0);

    const tamperedHash = verifyReceipt({ ...record, hash: "0".repeat(64) });
    expect(tamperedHash.valid).toBe(false);
    expect(tamperedHash.reasons).toContain("Hash does not match payload");

    const tamperedSignature = verifyReceipt({ ...record, signature: Buffer.from("not valid").toString("base64") });
    expect(tamperedSignature.valid).toBe(false);
    expect(tamperedSignature.reasons.some((reason) => reason.includes("signature"))).toBe(true);
  });

  it("verifies a linked chain and rejects gaps or broken links", () => {
    const first = signReceipt(buildReceiptPayload(USER, response(), "GENESIS"), 1);
    const second = signReceipt(buildReceiptPayload(USER, response(), first.hash), 2);
    expect(verifyReceiptChain([first, second]).valid).toBe(true);

    const brokenLink = verifyReceiptChain([first, { ...second, prevHash: "deadbeef" }]);
    expect(brokenLink.valid).toBe(false);
    expect(brokenLink.reasons.some((reason) => reason.includes("does not link"))).toBe(true);

    const gap = verifyReceiptChain([first, { ...second, seq: 3 }]);
    expect(gap.valid).toBe(false);
    expect(gap.reasons.some((reason) => reason.includes("Sequence gap"))).toBe(true);

    const incomplete = signReceipt(buildReceiptPayload(USER, response(), "NOT_GENESIS"), 1);
    const chain = verifyReceiptChain([incomplete]);
    expect(chain.valid).toBe(false);
    expect(chain.reasons.some((reason) => reason.includes("GENESIS"))).toBe(true);
  });

  it("documents what a receipt proves and does not prove", () => {
    const payload = buildReceiptPayload(USER, response(), "GENESIS");
    expect(payload.disclaimer).toContain("does not prove");
    expect(payload.disclaimer).toContain("still online");
  });
});
