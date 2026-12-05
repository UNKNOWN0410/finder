import { describe, expect, it } from "vitest";
import { buildCsp, buildSecurityHeaders } from "@/lib/security-headers";

describe("Content-Security-Policy", () => {
  it("uses a per-response nonce with strict-dynamic", () => {
    const csp = buildCsp("abc123");
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
  });

  it("only allows eval in development", () => {
    expect(buildCsp("n", { dev: true })).toContain("'unsafe-eval'");
    expect(buildCsp("n", { dev: false })).not.toContain("'unsafe-eval'");
  });

  it("upgrades insecure requests in production only", () => {
    expect(buildCsp("n", { dev: false })).toContain("upgrade-insecure-requests");
    expect(buildCsp("n", { dev: true })).not.toContain("upgrade-insecure-requests");
  });
});

describe("security headers", () => {
  it("sets MIME sniffing, framing, referrer and permissions policies", () => {
    const headers = buildSecurityHeaders("nonce", { dev: false, https: true });
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Permissions-Policy"]).toContain("camera=()");
    expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(headers["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    expect(headers["Content-Security-Policy"]).toContain("nonce-nonce");
  });

  it("sends HSTS only over HTTPS", () => {
    expect(buildSecurityHeaders("n", { dev: false, https: true })["Strict-Transport-Security"]).toContain(
      "max-age=63072000",
    );
    expect(buildSecurityHeaders("n", { dev: true, https: false })).not.toHaveProperty(
      "Strict-Transport-Security",
    );
  });

  it("generates a fresh nonce per request through the middleware contract", async () => {
    const { middleware, config } = await import("@/middleware");
    expect(config.matcher).toBeTruthy();
    const { NextRequest } = await import("next/server");
    const first = middleware(new NextRequest("https://app.example/"));
    const second = middleware(new NextRequest("https://app.example/"));
    const nonceOf = (response: Response) =>
      (response.headers.get("content-security-policy") ?? "").match(/'nonce-([a-f0-9]{32})'/)?.[1];
    expect(nonceOf(first)).toBeTruthy();
    expect(nonceOf(first)).not.toBe(nonceOf(second));
  });
});
