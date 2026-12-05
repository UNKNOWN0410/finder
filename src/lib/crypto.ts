import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
let cachedKey: Buffer | null = null;

function ensureDataDir(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

/** Load the AES-256-GCM key. In development a key is generated on first use. */
export function getDataKey(): Buffer {
  if (cachedKey) return cachedKey;
  const fromEnv = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (fromEnv) {
    if (!/^[0-9a-fA-F]{64}$/.test(fromEnv)) {
      throw new Error("DATA_ENCRYPTION_KEY must be 64 hex characters (32 bytes)");
    }
    cachedKey = Buffer.from(fromEnv, "hex");
    return cachedKey;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATA_ENCRYPTION_KEY is required in production");
  }
  ensureDataDir();
  const file = path.join(DATA_DIR, "dev-data-key");
  if (fs.existsSync(file)) {
    const hex = fs.readFileSync(file, "utf8").trim();
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("Corrupt development data key");
    cachedKey = Buffer.from(hex, "hex");
    return cachedKey;
  }
  const key = randomBytes(32);
  fs.writeFileSync(file, key.toString("hex"), { mode: 0o600 });
  cachedKey = key;
  return key;
}

export function resetCryptoForTests(): void {
  cachedKey = null;
}

export function encryptString(plaintext: string, key: Buffer = getDataKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptString(payload: string, key: Buffer = getDataKey()): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unsupported ciphertext format");
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const ciphertext = Buffer.from(parts[3], "base64url");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid ciphertext metadata");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function encryptJson(value: unknown, key: Buffer = getDataKey()): string {
  return encryptString(JSON.stringify(value), key);
}

export function decryptJson<T>(payload: string, key: Buffer = getDataKey()): T {
  return JSON.parse(decryptString(payload, key)) as T;
}

export function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Deterministic JSON for signatures: sorted keys, no undefined values. */
export function stableStringify(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== "object") return input;
    if (Array.isArray(input)) return input.map(normalize);
    const obj = input as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] !== undefined) out[key] = normalize(obj[key]);
    }
    return out;
  };
  return JSON.stringify(normalize(value));
}
