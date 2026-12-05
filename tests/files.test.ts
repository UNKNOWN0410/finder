import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { checkDeclaredExtension, detectMagic, extensionOf } from "@/lib/files/magic";
import {
  MAX_UPLOAD_BYTES,
  deleteQuarantinedFile,
  scanUpload,
  setKnownMalwareHashesForTests,
  validateUploadSize,
} from "@/lib/files/scan";
import { extractPdfIsolated, PDF_MAX_PAGES } from "@/lib/files/pdf";
import { sha256Hex } from "@/lib/crypto";
import { db } from "@/lib/db";
import { applyAuditTriggers, dropAuditTriggers } from "@/lib/audit-triggers";

const PDF_BYTES = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "utf8");
const createdHashes: string[] = [];
const createdFiles: string[] = [];

async function cleanupHash(hash: string): Promise<void> {
  // The audit log is append-only at the database layer, so test cleanup has to
  // lift the triggers, delete its own rows, and restore them.
  await dropAuditTriggers(db);
  await db.auditEvent.deleteMany({
    where: { type: "file.scan", detail: { contains: hash.slice(0, 12) } },
  });
  await applyAuditTriggers(db);
  await db.fileScan.deleteMany({ where: { sha256: hash } });
}

beforeAll(() => {
  setKnownMalwareHashesForTests([]);
});

afterAll(async () => {
  for (const file of createdFiles) deleteQuarantinedFile(file);
  for (const hash of createdHashes) await cleanupHash(hash);
  setKnownMalwareHashesForTests([]);
  await db.$disconnect();
});

describe("magic-byte detection", () => {
  it("identifies common containers by their signature", () => {
    expect(detectMagic(PDF_BYTES).kind).toBe("pdf");
    expect(detectMagic(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).kind).toBe("png");
    expect(detectMagic(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).kind).toBe("jpeg");
    expect(detectMagic(Buffer.from("GIF89a")).kind).toBe("gif");
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP")]);
    expect(detectMagic(webp).kind).toBe("webp");
    expect(detectMagic(Buffer.from([0x50, 0x4b, 0x03, 0x04])).kind).toBe("zip");
    expect(detectMagic(Buffer.from('{"a":1}')).kind).toBe("json");
    expect(detectMagic(Buffer.from("<!doctype html><html></html>")).kind).toBe("html");
    expect(detectMagic(Buffer.from("plain text notes")).kind).toBe("text");
  });

  it("rejects NUL bytes and binary noise as unknown", () => {
    expect(detectMagic(Buffer.from([0x00, 0x01, 0x02])).kind).toBe("unknown");
    const binary = Buffer.alloc(200, 0x01);
    expect(detectMagic(binary).kind).toBe("unknown");
  });
});

describe("extension checks", () => {
  it("extracts lowercase extensions", () => {
    expect(extensionOf("Report.PDF")).toBe(".pdf");
    expect(extensionOf("archive.tar.gz")).toBe(".gz");
    expect(extensionOf("no-extension")).toBe("");
  });

  it("rejects a declared extension that contradicts the bytes", () => {
    const magic = detectMagic(PDF_BYTES);
    expect(checkDeclaredExtension("report.pdf", magic).ok).toBe(true);
    expect(checkDeclaredExtension("report.png", magic).ok).toBe(false);
    expect(checkDeclaredExtension("notes.txt", detectMagic(Buffer.from("hello"))).ok).toBe(true);
    expect(checkDeclaredExtension("data.csv", detectMagic(Buffer.from("a,b\n1,2"))).ok).toBe(true);
  });
});

describe("upload scanning and quarantine", () => {
  it("accepts a matching PDF, quarantines it and records the hash", async () => {
    const result = await scanUpload(PDF_BYTES, "notice.pdf");
    createdHashes.push(result.sha256);
    if (result.quarantinePath) createdFiles.push(result.quarantinePath);

    expect(result.verdict).toBe("unscanned");
    expect(result.magic).toBe("pdf");
    expect(result.mime).toBe("application/pdf");
    expect(result.sha256).toBe(sha256Hex(PDF_BYTES));
    expect(result.thirdPartyConsentRequired).toBe(true);
    expect(result.quarantinePath && fs.existsSync(result.quarantinePath)).toBe(true);
    expect(fs.readFileSync(result.quarantinePath!, "utf8")).toContain("%PDF-");
  });

  it("blocks an extension mismatch instead of trusting the name", async () => {
    const result = await scanUpload(PDF_BYTES, "innocent.png");
    createdHashes.push(result.sha256);
    if (result.quarantinePath) createdFiles.push(result.quarantinePath);
    expect(result.verdict).toBe("blocked");
    expect(result.detail).toContain("bytes look like pdf");
  });

  it("blocks binary files with an unremarkable name", async () => {
    const bytes = Buffer.alloc(64, 0x00);
    const result = await scanUpload(bytes, "notes.txt");
    createdHashes.push(result.sha256);
    if (result.quarantinePath) createdFiles.push(result.quarantinePath);
    expect(result.verdict).toBe("blocked");
    expect(result.detail).toMatch(/NUL|unrecognised binary/);
  });

  it("matches known-malware hashes before any third-party call", async () => {
    setKnownMalwareHashesForTests([{ sha256: sha256Hex(PDF_BYTES), label: "test fixture" }]);
    const result = await scanUpload(PDF_BYTES, "notice.pdf");
    setKnownMalwareHashesForTests([]);
    createdHashes.push(result.sha256);
    if (result.quarantinePath) createdFiles.push(result.quarantinePath);
    expect(result.verdict).toBe("known-malware");
    expect(result.knownHash).toBe(true);
    expect(result.detail).toContain("must not be opened");
  });

  it("enforces size limits before reading the file", () => {
    expect(() => validateUploadSize(0)).toThrow(/Empty/);
    expect(() => validateUploadSize(MAX_UPLOAD_BYTES + 1)).toThrow(/larger/);
    expect(() => validateUploadSize(1024)).not.toThrow();
  });
});

describe("isolated PDF extraction", () => {
  it("extracts text in a separate process", async () => {
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const page = document.addPage([320, 200]);
    page.drawText("Hello isolated PDF", { x: 20, y: 100, size: 12, font });
    const bytes = Buffer.from(await document.save());

    const result = await extractPdfIsolated(bytes);
    expect(result.isolated).toBe(true);
    expect(result.pages).toBe(1);
    expect(result.text).toContain("Hello isolated PDF");
    expect(result.truncated).toBe(false);
  });

  it("reports parser failure without crashing the parent", async () => {
    await expect(extractPdfIsolated(Buffer.from("this is not a pdf"))).rejects.toThrow(/PDF worker/);
  });

  it("caps the number of pages the worker will render", () => {
    expect(PDF_MAX_PAGES).toBe(30);
  });
});
