
import { readFileSync } from "node:fs";
const MAX_PAGES = 30;
const MAX_CHARS = 60000;
const pdfjs = await import("file:///D:/cyber%20dump/finder/node_modules/pdfjs-dist/legacy/build/pdf.mjs");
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
    text += pageText + "\n";
  }
  process.stdout.write(JSON.stringify({ text: text.trim(), pages: doc.numPages, truncated }));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: String(error && error.message ? error.message : error).slice(0, 300) }));
}
