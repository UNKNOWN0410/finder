import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SearchResponse } from "./types";
import { stableStringify } from "./crypto";
import { db } from "./db";

const DATA_DIR = path.join(process.cwd(), "data");
const KEY_FILE = path.join(DATA_DIR, "receipt-key.pem");
let cachedPrivate: ReturnType<typeof createPrivateKey> | null = null;

function ensureDataDir(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

/** Load the Ed25519 signing key. Dev generates a 0600 key under ./data. */
export function getReceiptPrivateKey() {
  if (cachedPrivate) return cachedPrivate;
  const fromEnv = process.env.RECEIPT_PRIVATE_KEY_PEM_B64?.trim();
  if (fromEnv) {
    const pem = Buffer.from(fromEnv, "base64").toString("utf8");
    cachedPrivate = createPrivateKey(pem);
    return cachedPrivate;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("RECEIPT_PRIVATE_KEY_PEM_B64 is required in production");
  }
  ensureDataDir();
  if (fs.existsSync(KEY_FILE)) {
    cachedPrivate = createPrivateKey(fs.readFileSync(KEY_FILE, "utf8"));
    return cachedPrivate;
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  fs.writeFileSync(KEY_FILE, pem, { mode: 0o600 });
  cachedPrivate = createPrivateKey(pem);
  return cachedPrivate;
}

export function getReceiptPublicKeyPem(): string {
  const publicKey = createPublicKey(getReceiptPrivateKey());
  return publicKey.export({ type: "spki", format: "pem" }).toString();
}

export function receiptKeyFingerprint(): string {
  const publicKey = createPublicKey(getReceiptPrivateKey());
  const der = publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("base64url").slice(0, 22);
}

export function resetReceiptKeyForTests(): void {
  cachedPrivate = null;
}

export interface ReceiptPayload {
  version: 1;
  app: "Finder";
  issuedAt: string;
  keyFingerprint: string;
  user: { id: string; emailHash: string };
  search: {
    id: string;
    query: string;
    createdAt: string;
    lenses: SearchResponse["router"]["lenses"];
    budget: SearchResponse["budget"];
  };
  sources: Array<{
    id: string;
    url: string;
    title: string;
    lens: string;
    publishedAt: string | null;
    dateConfidence: string;
    location: string | null;
    locationKind: string | null;
    trustScore: number;
    trustBreakdown: {
      tier: number;
      freshness: number;
      corroboration: number;
      spam: number;
      weights: SearchResponse["sources"][number]["rank"]["weights"];
      reasons: string[];
    };
    contentHash: string | null;
  }>;
  previousHash: string;
  disclaimer: string;
}

export interface ReceiptRecord {
  seq: number;
  payload: string;
  signature: string;
  hash: string;
  prevHash: string;
  keyFingerprint: string;
}

export const RECEIPT_DISCLAIMER =
  "This receipt proves Finder issued this record, that it has not been altered, and that it follows the previous receipt in the chain. It does not prove that the cited sources are true, independent, or still online, nor that the synthesis is correct.";

export function buildReceiptPayload(
  user: { id: string; email: string },
  response: SearchResponse,
  previousHash: string,
  issuedAt = new Date(),
): ReceiptPayload {
  const emailHash = createHash("sha256")
    .update(`${user.id}:${user.email}:${process.env.RECEIPT_EMAIL_SALT ?? "finder"}`)
    .digest("hex")
    .slice(0, 32);
  return {
    version: 1,
    app: "Finder",
    issuedAt: issuedAt.toISOString(),
    keyFingerprint: receiptKeyFingerprint(),
    user: { id: user.id, emailHash },
    search: {
      id: response.id,
      query: response.query,
      createdAt: response.createdAt,
      lenses: response.router.lenses,
      budget: response.budget,
    },
    sources: response.sources.map((source) => ({
      id: source.id,
      url: source.url,
      title: source.title,
      lens: source.lens,
      publishedAt: source.publishedAt,
      dateConfidence: source.dateConfidence,
      location: source.location?.label ?? null,
      locationKind: source.location?.kind ?? null,
      trustScore: source.rank.score,
      trustBreakdown: {
        tier: source.rank.tier.value,
        freshness: source.rank.freshness.value,
        corroboration: source.rank.corroboration.value,
        spam: source.rank.spam.value,
        weights: source.rank.weights,
        reasons: source.rank.reasons.map((r) => `${r.label}: ${r.detail}`),
      },
      contentHash: source.contentHash ?? null,
    })),
    previousHash,
    disclaimer: RECEIPT_DISCLAIMER,
  };
}

export function signReceipt(payload: ReceiptPayload, seq: number): ReceiptRecord {
  const canonical = stableStringify(payload);
  const hash = createHash("sha256").update(canonical).digest("hex");
  const signature = sign(null, Buffer.from(canonical, "utf8"), getReceiptPrivateKey()).toString("base64");
  return {
    seq,
    payload: canonical,
    signature,
    hash,
    prevHash: payload.previousHash,
    keyFingerprint: payload.keyFingerprint,
  };
}

export interface VerifyResult {
  valid: boolean;
  reasons: string[];
  payload?: ReceiptPayload;
}

export function verifyReceipt(record: Pick<ReceiptRecord, "payload" | "signature" | "hash">, publicKeyPem = getReceiptPublicKeyPem()): VerifyResult {
  const reasons: string[] = [];
  let payload: ReceiptPayload;
  try {
    payload = JSON.parse(record.payload) as ReceiptPayload;
  } catch {
    return { valid: false, reasons: ["Payload is not valid JSON"] };
  }
  const canonical = stableStringify(payload);
  if (canonical !== record.payload) reasons.push("Payload is not in canonical form (possible re-serialisation tampering)");
  const expectedHash = createHash("sha256").update(record.payload).digest("hex");
  if (expectedHash !== record.hash) reasons.push("Hash does not match payload");
  try {
    const ok = verify(
      null,
      Buffer.from(record.payload, "utf8"),
      createPublicKey(publicKeyPem),
      Buffer.from(record.signature, "base64"),
    );
    if (!ok) reasons.push("Ed25519 signature is invalid");
  } catch {
    reasons.push("Signature could not be verified");
  }
  if (payload.keyFingerprint !== receiptKeyFingerprint()) {
    reasons.push("Key fingerprint does not match this Finder instance");
  }
  return { valid: reasons.length === 0, reasons, payload };
}

export interface ChainResult {
  valid: boolean;
  reasons: string[];
  receipts: Array<{ seq: number; hash: string; valid: boolean }>;
}

export function verifyReceiptChain(records: Array<Pick<ReceiptRecord, "seq" | "payload" | "signature" | "hash" | "prevHash">>): ChainResult {
  const reasons: string[] = [];
  const sorted = [...records].sort((a, b) => a.seq - b.seq);
  const results: ChainResult["receipts"] = [];
  let previous: (typeof sorted)[number] | null = null;
  for (const record of sorted) {
    const single = verifyReceipt(record);
    const accepted = single.valid;
    results.push({ seq: record.seq, hash: record.hash, valid: accepted });
    if (!accepted) {
      reasons.push(`Receipt #${record.seq} failed verification: ${single.reasons.join("; ")}`);
    }
    if (previous) {
      if (record.seq !== previous.seq + 1) reasons.push(`Sequence gap between #${previous.seq} and #${record.seq}`);
      if (record.prevHash !== previous.hash) reasons.push(`Receipt #${record.seq} does not link to the previous hash`);
    } else if (record.prevHash !== "GENESIS") {
      reasons.push(`First supplied receipt (#${record.seq}) does not start at GENESIS — the chain is incomplete`);
    }
    previous = record;
  }
  return { valid: reasons.length === 0 && results.every((r) => r.valid), reasons, receipts: results };
}

export interface StoredReceipt {
  id: string;
  seq: number;
  query: string;
  payload: string;
  signature: string;
  hash: string;
  prevHash: string;
  keyFingerprint: string;
  createdAt: string;
}

export async function issueReceipt(
  user: { id: string; email: string },
  response: SearchResponse,
): Promise<StoredReceipt> {
  const last = await db.receipt.findFirst({
    where: { userId: user.id },
    orderBy: { seq: "desc" },
  });
  const seq = (last?.seq ?? 0) + 1;
  const prevHash = last?.hash ?? "GENESIS";
  const payload = buildReceiptPayload(user, response, prevHash);
  const record = signReceipt(payload, seq);
  const row = await db.receipt.create({
    data: {
      userId: user.id,
      seq,
      query: response.query,
      payload: record.payload,
      signature: record.signature,
      prevHash: record.prevHash,
      hash: record.hash,
      keyFingerprint: record.keyFingerprint,
    },
  });
  return {
    id: row.id,
    seq: row.seq,
    query: row.query,
    payload: row.payload,
    signature: row.signature,
    hash: row.hash,
    prevHash: row.prevHash,
    keyFingerprint: row.keyFingerprint,
    createdAt: row.createdAt.toISOString(),
  };
}
