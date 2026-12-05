import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.join(process.cwd(), "extension");
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Record<string, any>;
const background = fs.readFileSync(path.join(dir, "background.js"), "utf8");
const popupHtml = fs.readFileSync(path.join(dir, "popup.html"), "utf8");
const popupJs = fs.readFileSync(path.join(dir, "popup.js"), "utf8");

describe("MV3 extension security posture", () => {
  it("is Manifest V3 with the minimum permission set", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(new Set(manifest.permissions)).toEqual(new Set(["activeTab", "storage"]));
    expect(manifest.host_permissions).toEqual(["http://localhost:3000/*"]);
  });

  it("has no content scripts and no web-accessible resources", () => {
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.web_accessible_resources).toEqual([]);
    expect(JSON.stringify(manifest)).not.toMatch(/<all_urls>|\*:\/\//);
  });

  it("locks extension pages to packaged scripts", () => {
    const csp: string = manifest.content_security_policy.extension_pages;
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("http:");
  });

  it("loads no inline or remote scripts in the popup", () => {
    const scripts = [...popupHtml.matchAll(/<script\b([^>]*)>/gi)].map((match) => match[1] ?? "");
    expect(scripts.length).toBeGreaterThan(0);
    for (const attrs of scripts) {
      expect(attrs).toMatch(/\bsrc="[^"]+"/);
      expect(attrs).not.toMatch(/https?:|unsafe-inline/);
    }
    expect(popupHtml).not.toMatch(/on(click|load|error)\s*=/i);
    expect(popupJs + background).not.toMatch(/\beval\(|new Function\(|importScripts\(/);
  });

  it("validates the message sender and the payload", () => {
    expect(background).toContain("sender.id !== chrome.runtime.id");
    expect(background).toContain("/^fx_[A-Za-z0-9_-]{20,}$/");
    expect(background).toContain('url.protocol === "http:" || url.protocol === "https:"');
    expect(background).toContain("chrome.storage.session.remove(TOKEN_KEY)");
    expect(background).not.toMatch(/document\.cookie|localStorage/);
  });

  it("sends only the current tab's URL, title and lens", () => {
    expect(background).toContain("chrome.tabs.query({ active: true, currentWindow: true })");
    const payloadBlock = /const payload = \{[\s\S]*?\};/.exec(background)?.[0] ?? "";
    expect(payloadBlock).toContain("url:");
    expect(payloadBlock).toContain("title:");
    expect(payloadBlock).toContain("lens:");
    expect(payloadBlock).not.toMatch(/cookie|content|selection|html/i);
  });
});
