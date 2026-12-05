import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isAllowedContentType,
  resolveAndValidate,
  safeFetch,
  safeFetchJson,
  type SafeFetchEvent,
} from "@/lib/fetch/safe-fetch";

let server: Server;
let base = "";
let port = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/ok") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<h1>ok</h1>");
      return;
    }
    if (url === "/json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (url === "/binary") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.from([0, 1, 2, 3]));
      return;
    }
    if (url === "/no-type") {
      res.writeHead(200);
      res.end("no content type");
      return;
    }
    if (url === "/big") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("x".repeat(5000));
      return;
    }
    if (url === "/slow") {
      res.writeHead(200, { "content-type": "text/plain" });
      // Never end: the client is expected to time out and destroy the socket.
      return;
    }
    if (url === "/redirect") {
      // No Content-Type on purpose: redirects legitimately omit it.
      res.writeHead(302, { location: "/ok" });
      res.end();
      return;
    }
    if (url === "/loop") {
      res.writeHead(302, { location: "/loop" });
      res.end();
      return;
    }
    if (url === "/to-file") {
      res.writeHead(302, { location: "file:///etc/passwd" });
      res.end();
      return;
    }
    if (url === "/headers") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          host: req.headers.host,
          remote: req.socket.remoteAddress,
          userAgent: req.headers["user-agent"],
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind");
  port = address.port;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const local = { allowPrivateForTest: true, allowNonStandardPortForTest: true };

describe("URL policy", () => {
  it("rejects non-HTTP protocols", async () => {
    await expect(resolveAndValidate("file:///etc/passwd")).rejects.toMatchObject({ code: "BLOCKED_PROTOCOL" });
    await expect(resolveAndValidate("ftp://example.com/x")).rejects.toMatchObject({ code: "BLOCKED_PROTOCOL" });
  });

  it("rejects credentials in the URL", async () => {
    await expect(resolveAndValidate("http://user:pass@example.com/")).rejects.toMatchObject({ code: "CREDENTIALS" });
    await expect(resolveAndValidate("https://token@example.com/")).rejects.toMatchObject({ code: "CREDENTIALS" });
  });

  it("rejects non-default ports", async () => {
    await expect(resolveAndValidate("http://example.com:8080/")).rejects.toMatchObject({ code: "BLOCKED_PORT" });
    await expect(resolveAndValidate("https://example.com:8443/")).rejects.toMatchObject({ code: "BLOCKED_PORT" });
  });

  it("blocks literal loopback and metadata addresses", async () => {
    await expect(resolveAndValidate("http://127.0.0.1/")).rejects.toMatchObject({ code: "BLOCKED_IP" });
    await expect(resolveAndValidate("http://169.254.169.254/latest/meta-data/")).rejects.toMatchObject({
      code: "BLOCKED_IP",
    });
    await expect(resolveAndValidate("http://[::1]/")).rejects.toMatchObject({ code: "BLOCKED_IP" });
    await expect(resolveAndValidate("http://2130706433/")).rejects.toMatchObject({ code: "BLOCKED_IP" });
  });

  it("rejects a hostname if any DNS answer is blocked", async () => {
    const lookup = async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];
    await expect(resolveAndValidate("http://mixed.example/", { lookup })).rejects.toMatchObject({
      code: "BLOCKED_IP",
    });
  });

  it("falls back to a DNS failure error when resolution throws", async () => {
    const lookup = async () => {
      throw new Error("NXDOMAIN");
    };
    await expect(resolveAndValidate("http://missing.example/", { lookup })).rejects.toMatchObject({
      code: "DNS_FAILURE",
    });
  });
});

describe("safeFetch transport hardening", () => {
  it("fetches a normal page and preserves the host header", async () => {
    const result = await safeFetch(`${base}/ok`, local);
    expect(result.status).toBe(200);
    expect(result.contentType).toContain("text/html");
    expect(result.body.toString("utf8")).toContain("ok");
    expect(result.redirects).toEqual([`${base}/ok`]);
  });

  it("pins the socket to the validated DNS answer", async () => {
    let lookedUp = "";
    const result = await safeFetch(`http://pinned.test:${port}/headers`, {
      ...local,
      lookup: async (hostname) => {
        lookedUp = hostname;
        return [{ address: "127.0.0.1", family: 4 }];
      },
    });
    const seen = JSON.parse(result.body.toString("utf8")) as { host: string; remote: string };
    expect(lookedUp).toBe("pinned.test");
    expect(seen.host).toBe(`pinned.test:${port}`);
    expect(seen.remote === "127.0.0.1" || seen.remote === "::ffff:127.0.0.1").toBe(true);
  });

  it("follows a redirect that has no Content-Type", async () => {
    const result = await safeFetch(`${base}/redirect`, local);
    expect(result.status).toBe(200);
    expect(result.finalUrl).toBe(`${base}/ok`);
    expect(result.redirects).toHaveLength(2);
  });

  it("caps redirect chains", async () => {
    await expect(safeFetch(`${base}/loop`, { ...local, maxRedirects: 2 })).rejects.toMatchObject({
      code: "REDIRECT_LIMIT",
    });
  });

  it("re-validates redirect targets and rejects non-HTTP schemes", async () => {
    const events: SafeFetchEvent[] = [];
    await expect(
      safeFetch(`${base}/to-file`, { ...local, onEvent: (event) => void events.push(event) }),
    ).rejects.toMatchObject({ code: "BLOCKED_PROTOCOL" });
    expect(events.some((event) => event.phase === "redirect" && event.allowed === false)).toBe(true);
  });

  it("enforces the content-type allowlist", async () => {
    await expect(safeFetch(`${base}/binary`, local)).rejects.toMatchObject({ code: "CONTENT_TYPE" });
    await expect(safeFetch(`${base}/no-type`, local)).rejects.toMatchObject({ code: "CONTENT_TYPE" });
    await expect(
      safeFetch(`${base}/ok`, { ...local, allowedContentTypes: ["application/json"] }),
    ).rejects.toMatchObject({ code: "CONTENT_TYPE" });
  });

  it("caps response size before buffering it all", async () => {
    await expect(safeFetch(`${base}/big`, { ...local, maxBytes: 100 })).rejects.toMatchObject({
      code: "TOO_LARGE",
    });
  });

  it("times out slow responses", async () => {
    await expect(safeFetch(`${base}/slow`, { ...local, timeoutMs: 120 })).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });

  it("rejects header injection", async () => {
    await expect(
      safeFetch(`${base}/ok`, { ...local, headers: { "x-test": "value\r\nx-evil: 1" } }),
    ).rejects.toMatchObject({ code: "INVALID_URL" });
  });

  it("parses JSON only when the body is JSON", async () => {
    const { data } = await safeFetchJson<{ ok: boolean }>(`${base}/json`, local);
    expect(data.ok).toBe(true);
    await expect(safeFetchJson(`${base}/ok`, local)).rejects.toMatchObject({ code: "CONTENT_TYPE" });
  });

  it("emits audit events for resolution and response", async () => {
    const events: SafeFetchEvent[] = [];
    await safeFetch(`${base}/ok`, { ...local, onEvent: (event) => void events.push(event) });
    expect(events.some((event) => event.phase === "resolve" && event.allowed)).toBe(true);
    expect(events.some((event) => event.phase === "response" && event.status === 200)).toBe(true);
  });
});

describe("content-type matching", () => {
  it("matches base types, +json, +xml and declared text types", () => {
    expect(isAllowedContentType("text/html; charset=utf-8", ["text/html"])).toBe(true);
    expect(isAllowedContentType("application/vnd.api+json", ["application/json"])).toBe(true);
    expect(isAllowedContentType("application/atom+xml", ["application/xml"])).toBe(true);
    expect(isAllowedContentType("text/markdown", ["text/markdown"])).toBe(true);
    expect(isAllowedContentType("image/png", ["text/html"])).toBe(false);
    expect(isAllowedContentType("", ["text/html"])).toBe(false);
  });
});
