import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const PDF_MAX_PAGES = 30;
export const PDF_MAX_CHARS = 60_000;
export const PDF_MEMORY_MB = 160;
export const PDF_TIMEOUT_MS = 12_000;

const WORKER_DIR = path.join(process.cwd(), "data", "pdf-worker");
const WORKER_FILE = path.join(WORKER_DIR, "sandbox.mjs");

/**
 * The worker is a standalone ESM file so Node can run it as a separate process
 * with a hard heap cap. It receives ONLY the PDF bytes on stdin and returns
 * plain text on stdout: no environment secrets, no filesystem paths, no network
 * helpers are exposed to the parser.
 */
function workerSource(pdfjsPath: string): string {
  return `
import { readFileSync } from "node:fs";
const MAX_PAGES = ${PDF_MAX_PAGES};
const MAX_CHARS = ${PDF_MAX_CHARS};
const pdfjs = await import(${JSON.stringify(pdfjsPath)});
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const data = new Uint8Array(Buffer.concat(chunks));
try {
  const doc = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    maxImageSize: 0,
    verbosity: 0,
  }).promise;
  const pages = Math.min(doc.numPages, MAX_PAGES);
  let text = "";
  let truncated = doc.numPages > MAX_PAGES;
  for (let i = 1; i <= pages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    if (text.length + pageText.length > MAX_CHARS) {
      text += pageText.slice(0, Math.max(0, MAX_CHARS - text.length));
      truncated = true;
      break;
    }
    text += pageText + "\\n";
  }
  process.stdout.write(JSON.stringify({ text: text.trim(), pages: doc.numPages, truncated }));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: String(error && error.message ? error.message : error).slice(0, 300) }));
}
`;
}

function ensureWorker(pdfjsPath: string): void {
  fs.mkdirSync(WORKER_DIR, { recursive: true, mode: 0o700 });
  // Windows absolute paths are not valid ESM specifiers; file:// URLs are.
  fs.writeFileSync(WORKER_FILE, workerSource(pathToFileURL(pdfjsPath).href), { mode: 0o600 });
}

export interface PdfExtractResult {
  text: string;
  pages: number;
  truncated: boolean;
  isolated: boolean;
}

/**
 * Parse a PDF in a separate Node process with a capped heap and wall-clock
 * timeout. Any crash or timeout becomes a clean error: the parent never loads
 * the PDF parser itself.
 */
function resolvePdfjsPath(): string {
  const candidates = [
    path.join(process.cwd(), "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs"),
    path.join(process.cwd(), "..", "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs"),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("pdfjs-dist legacy build not found; run npm install");
  return found;
}

export async function extractPdfIsolated(pdfBytes: Buffer): Promise<PdfExtractResult> {
  const pdfjsPath = resolvePdfjsPath();
  ensureWorker(pdfjsPath);
  return await new Promise<PdfExtractResult>((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${PDF_MEMORY_MB}`, WORKER_FILE], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "", NODE_ENV: process.env.NODE_ENV ?? "production" },
      cwd: WORKER_DIR,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("PDF parsing timed out in the isolated worker"));
    }, PDF_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < PDF_MAX_CHARS * 4) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`PDF worker exited with code ${code}${stderr ? `: ${stderr.slice(0, 200)}` : ""}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as { text?: string; pages?: number; truncated?: boolean; error?: string };
        if (parsed.error) reject(new Error(`PDF worker: ${parsed.error}`));
        else resolve({ text: parsed.text ?? "", pages: parsed.pages ?? 0, truncated: Boolean(parsed.truncated), isolated: true });
      } catch {
        reject(new Error("PDF worker returned unreadable output"));
      }
    });
    child.stdin.write(pdfBytes);
    child.stdin.end();
  });
}
