import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { sha256Hex } from "../crypto";
import { db } from "../db";
import { checkDeclaredExtension, detectMagic, type MagicResult } from "./magic";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const QUARANTINE_DIR = path.join(process.cwd(), "data", "quarantine");

export type Verdict = "clean" | "known-malware" | "unscanned" | "suspicious" | "blocked";

export interface ScanResult {
  id: string;
  sha256: string;
  name: string;
  size: number;
  magic: string;
  mime: string;
  verdict: Verdict;
  detail: string;
  quarantinePath: string | null;
  knownHash: boolean;
  thirdPartyConsentRequired: true;
}

export interface KnownHash {
  sha256: string;
  label: string;
}

/**
 * Local, offline hash reputation. In production this list is populated from a
 * trusted feed; nothing is uploaded without explicit consent.
 */
let knownMalware: KnownHash[] = [];
export function setKnownMalwareHashesForTests(hashes: KnownHash[]): void {
  knownMalware = hashes;
}

function ensureQuarantine(): void {
  fs.mkdirSync(QUARANTINE_DIR, { recursive: true, mode: 0o700 });
}

/** Files are stored encrypted-at-rest-equivalent by permissions (0700/0600), never auto-opened. */
function quarantineWrite(buffer: Buffer, name: string): string {
  ensureQuarantine();
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "upload.bin";
  const target = path.join(QUARANTINE_DIR, `${Date.now()}-${randomBytes(6).toString("hex")}-${safe}`);
  fs.writeFileSync(target, buffer, { mode: 0o600, flag: "wx" });
  return target;
}

export function validateUploadSize(size: number): void {
  if (size <= 0) throw new Error("Empty upload");
  if (size > MAX_UPLOAD_BYTES) throw new Error(`File is larger than ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`);
}

/**
 * Scan an upload without opening it. Order matters: size cap → magic bytes →
 * extension agreement → hash reputation → quarantine record. Executables and
 * unknown binaries are blocked outright.
 */
export async function scanUpload(buffer: Buffer, declaredName: string, userId?: string): Promise<ScanResult> {
  validateUploadSize(buffer.length);
  const magic: MagicResult = detectMagic(buffer);
  const hash = sha256Hex(buffer);
  const nameCheck = checkDeclaredExtension(declaredName, magic);

  let verdict: Verdict;
  let detail: string;
  if (!nameCheck.ok) {
    verdict = "blocked";
    detail = nameCheck.reason ?? "Extension does not match content.";
  } else if (magic.kind === "unknown") {
    verdict = "blocked";
    detail = magic.detail;
  } else {
    const known =
      knownMalware.find((entry) => entry.sha256 === hash) ??
      (await db.fileScan.findFirst({ where: { sha256: hash, verdict: "known-malware" } }));
    if (known) {
      verdict = "known-malware";
      detail = "SHA-256 matches a known-malware hash; file is quarantined and must not be opened.";
    } else {
      verdict = "unscanned";
      detail = `Magic bytes agree (${magic.detail}). No malware scanner has run; analysis is offline.`;
    }
  }

  const quarantinePath = quarantineWrite(buffer, declaredName);
  const record = await db.fileScan.create({
    data: {
      userId: userId ?? null,
      sha256: hash,
      name: declaredName.slice(0, 200),
      size: buffer.length,
      magic: magic.kind,
      verdict,
      detail,
      quarantinePath,
    },
  });
  await db.$executeRawUnsafe(
    // audit trail without importing the audit helper (avoids a cycle)
    "INSERT INTO AuditEvent (id, type, detail, createdAt) VALUES (?, ?, ?, datetime('now'))",
    randomBytes(12).toString("base64url"),
    "file.scan",
    `Upload ${hash.slice(0, 12)}… ${verdict} (${magic.kind})`,
  );

  return {
    id: record.id,
    sha256: hash,
    name: declaredName,
    size: buffer.length,
    magic: magic.kind,
    mime: magic.mime,
    verdict,
    detail,
    quarantinePath,
    knownHash: Boolean(knownMalware.find((entry) => entry.sha256 === hash)),
    thirdPartyConsentRequired: true,
  };
}

export function deleteQuarantinedFile(quarantinePath: string): void {
  if (!quarantinePath.startsWith(QUARANTINE_DIR + path.sep)) return;
  try {
    fs.unlinkSync(quarantinePath);
  } catch {
    // already gone
  }
}
