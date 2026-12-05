/**
 * File type detection by magic bytes. The extension is only a hint: a file is
 * rejected when its declared extension disagrees with what the bytes say.
 */

export type FileKind =
  | "pdf"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "zip"
  | "json"
  | "html"
  | "text"
  | "unknown";

export interface MagicResult {
  kind: FileKind;
  mime: string;
  extensions: string[];
  /** Human-readable explanation shown in the UI. */
  detail: string;
}

const ZIP_EXTENSIONS = [".zip", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".epub"];

function startsWith(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

export function detectMagic(buffer: Buffer): MagicResult {
  if (startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { kind: "pdf", mime: "application/pdf", extensions: [".pdf"], detail: "PDF header %PDF-" };
  }
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "png", mime: "image/png", extensions: [".png"], detail: "PNG signature" };
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return { kind: "jpeg", mime: "image/jpeg", extensions: [".jpg", ".jpeg"], detail: "JPEG SOI marker" };
  }
  if (startsWith(buffer, [0x47, 0x49, 0x46, 0x38])) {
    return { kind: "gif", mime: "image/gif", extensions: [".gif"], detail: "GIF89a/87a header" };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { kind: "webp", mime: "image/webp", extensions: [".webp"], detail: "RIFF/WEBP container" };
  }
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06])) {
    return {
      kind: "zip",
      mime: "application/zip",
      extensions: ZIP_EXTENSIONS,
      detail: "ZIP container (office documents are ZIPs; contents are not inspected)",
    };
  }

  const head = buffer.subarray(0, 512).toString("utf8").replace(/^\uFEFF/, "");
  const trimmed = head.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(buffer.toString("utf8"));
      return { kind: "json", mime: "application/json", extensions: [".json"], detail: "Parses as JSON" };
    } catch {
      // fall through to text
    }
  }
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return { kind: "html", mime: "text/html", extensions: [".html", ".htm"], detail: "HTML document" };
  }
  // Reject NUL bytes and a high share of control characters as "not text".
  const sample = buffer.subarray(0, 4096);
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return { kind: "unknown", mime: "application/octet-stream", extensions: [], detail: "NUL byte — binary file" };
    if (byte < 9 || (byte > 13 && byte < 32)) control += 1;
  }
  if (sample.length > 0 && control / sample.length < 0.02) {
    return { kind: "text", mime: "text/plain", extensions: [".txt", ".md", ".csv", ".log"], detail: "Mostly printable text" };
  }
  return { kind: "unknown", mime: "application/octet-stream", extensions: [], detail: "Unrecognised binary signature" };
}

export function extensionOf(name: string): string {
  const match = /\.[a-z0-9]+$/i.exec(name);
  return match ? match[0].toLowerCase() : "";
}

export interface NameCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Ensure the claimed extension is plausible for the detected bytes. A PDF named
 * `.png` is rejected rather than silently re-typed: mismatches are a common
 * polyglot/evasion trick.
 */
export function checkDeclaredExtension(name: string, magic: MagicResult): NameCheck {
  const ext = extensionOf(name);
  if (!ext) return { ok: true, reason: "No extension declared; trusting magic bytes." };
  if (magic.kind === "unknown") return { ok: false, reason: `Declared ${ext} but the bytes are unrecognised binary.` };
  if (magic.extensions.includes(ext)) return { ok: true };
  if (magic.kind === "text" && [".csv", ".md", ".txt", ".json", ".log", ".html"].includes(ext)) return { ok: true };
  if (magic.kind === "zip" && ZIP_EXTENSIONS.includes(ext)) return { ok: true };
  return { ok: false, reason: `Declared ${ext} but the bytes look like ${magic.kind} (${magic.mime}).` };
}
