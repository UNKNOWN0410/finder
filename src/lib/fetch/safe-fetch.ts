import http from "node:http";
import https from "node:https";
import { promises as dns } from "node:dns";
import net from "node:net";
import { assertHostnameAllowed, canonicalIp, classifyIp, isIpLiteral, normalizeHost } from "../ip";

export type SafeFetchErrorCode =
  | "INVALID_URL"
  | "BLOCKED_PROTOCOL"
  | "CREDENTIALS"
  | "BLOCKED_PORT"
  | "BLOCKED_HOSTNAME"
  | "DNS_FAILURE"
  | "BLOCKED_IP"
  | "REDIRECT_LIMIT"
  | "INVALID_REDIRECT"
  | "CONTENT_TYPE"
  | "TOO_LARGE"
  | "TIMEOUT"
  | "NETWORK"
  | "ABORTED";

export class SafeFetchError extends Error {
  code: SafeFetchErrorCode;
  url: string;
  detail?: string;

  constructor(code: SafeFetchErrorCode, message: string, url: string, detail?: string) {
    super(message);
    this.name = "SafeFetchError";
    this.code = code;
    this.url = url;
    this.detail = detail;
  }
}

export interface DnsAnswer {
  address: string;
  family: number;
}

export type LookupFn = (hostname: string) => Promise<DnsAnswer[]>;

export interface SafeFetchEvent {
  url: string;
  allowed: boolean;
  phase: "resolve" | "request" | "redirect" | "response";
  ip?: string;
  reason?: string;
  status?: number;
}

export interface SafeFetchOptions {
  method?: "GET" | "POST" | "HEAD";
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  allowedContentTypes?: string[];
  lookup?: LookupFn;
  signal?: AbortSignal;
  onEvent?: (event: SafeFetchEvent) => void | Promise<void>;
  /** Test-only seam. Honoured only when NODE_ENV === "test". */
  allowPrivateForTest?: boolean;
  allowNonStandardPortForTest?: boolean;
}

export interface ResolvedTarget {
  url: URL;
  hostname: string;
  hostHeader: string;
  port: number;
  pinned: DnsAnswer;
  addresses: DnsAnswer[];
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string>;
  contentType: string;
  body: Buffer;
  finalUrl: string;
  redirects: string[];
  durationMs: number;
}

export const DEFAULT_ALLOWED_CONTENT_TYPES = [
  "text/html",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/xml",
  "text/event-stream",
  "application/json",
  "application/pdf",
  "application/xml",
  "application/xhtml+xml",
  "application/rss+xml",
  "application/atom+xml",
  "application/ld+json",
];

const BLOCKED_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "content-length",
]);

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function testMode(): boolean {
  return process.env.NODE_ENV === "test";
}

function emit(options: SafeFetchOptions, event: SafeFetchEvent): void {
  try {
    void options.onEvent?.(event);
  } catch {
    // Audit hooks must never break fetching.
  }
}

function defaultLookup(hostname: string): Promise<DnsAnswer[]> {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

function validateHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(headers ?? {})) {
    const key = rawKey.toLowerCase().trim();
    if (!key || BLOCKED_HEADERS.has(key)) continue;
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(key)) continue;
    const value = String(rawValue);
    if (/[\r\n\0]/.test(value)) {
      throw new SafeFetchError("INVALID_URL", `Header ${key} contains control characters`, "");
    }
    out[key] = value;
  }
  return out;
}

export function isAllowedContentType(contentType: string, allowlist: string[]): boolean {
  const base = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (!base) return false;
  if (allowlist.includes(base)) return true;
  if (base.endsWith("+json") && allowlist.includes("application/json")) return true;
  if (base.endsWith("+xml") && allowlist.includes("application/xml")) return true;
  if (base.startsWith("text/") && allowlist.includes(base)) return true;
  return false;
}

/** Resolve and validate a URL. Every DNS answer must be public. */
export async function resolveAndValidate(
  rawUrl: string,
  options: Pick<SafeFetchOptions, "lookup" | "allowPrivateForTest" | "allowNonStandardPortForTest" | "onEvent"> = {},
): Promise<ResolvedTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError("INVALID_URL", "URL is not parseable", rawUrl);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SafeFetchError("BLOCKED_PROTOCOL", `Only http(s) is allowed (${url.protocol})`, rawUrl);
  }
  if (url.username || url.password || /^[a-z]+:\/\/[^/]*@/i.test(rawUrl)) {
    throw new SafeFetchError("CREDENTIALS", "Credentials in URLs are not allowed", rawUrl);
  }

  const hostname = normalizeHost(url.hostname);
  if (!hostname) {
    throw new SafeFetchError("INVALID_URL", "Missing hostname", rawUrl);
  }
  if (hostname.includes("%")) {
    throw new SafeFetchError("BLOCKED_HOSTNAME", "IPv6 zone identifiers are not allowed", rawUrl);
  }

  const expectedPort = url.protocol === "https:" ? 443 : 80;
  const port = url.port ? Number(url.port) : expectedPort;
  const portOk =
    port === expectedPort || Boolean(options.allowNonStandardPortForTest && testMode());
  if (!portOk) {
    throw new SafeFetchError("BLOCKED_PORT", `Port ${url.port} is not allowed`, rawUrl);
  }

  emit(options, { url: rawUrl, allowed: true, phase: "resolve", reason: "URL parsed" });

  let addresses: DnsAnswer[];
  if (isIpLiteral(hostname)) {
    const canonical = canonicalIp(hostname);
    if (!canonical) {
      throw new SafeFetchError("BLOCKED_HOSTNAME", "Unparseable IP literal", rawUrl);
    }
    addresses = [{ address: canonical, family: net.isIP(canonical) }];
  } else {
    const hostCheck = assertHostnameAllowed(hostname);
    if (!hostCheck.allowed) {
      emit(options, { url: rawUrl, allowed: false, phase: "resolve", reason: hostCheck.reason });
      throw new SafeFetchError("BLOCKED_HOSTNAME", hostCheck.reason, rawUrl);
    }
    try {
      const lookup = options.lookup ?? defaultLookup;
      addresses = await lookup(hostname);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      emit(options, { url: rawUrl, allowed: false, phase: "resolve", reason: `DNS failure: ${detail}` });
      throw new SafeFetchError("DNS_FAILURE", `DNS resolution failed: ${detail}`, rawUrl);
    }
  }

  if (!addresses.length) {
    throw new SafeFetchError("DNS_FAILURE", "Hostname resolved to no addresses", rawUrl);
  }

  // Reject the whole host if *any* answer is blocked. This prevents a
  // round-robin / rebinding setup where one answer is public and another is not.
  const verdicts = addresses.map((a) => ({ answer: a, verdict: classifyIp(a.address) }));
  const blocked = verdicts.find((v) => !v.verdict.allowed);
  if (blocked && !(options.allowPrivateForTest && testMode())) {
    emit(options, {
      url: rawUrl,
      allowed: false,
      phase: "resolve",
      ip: blocked.answer.address,
      reason: blocked.verdict.reason,
    });
    throw new SafeFetchError("BLOCKED_IP", blocked.verdict.reason, rawUrl, blocked.answer.address);
  }

  // Prefer IPv4 for broader compatibility, then pin one validated answer.
  const pinnedAnswer =
    verdicts.find((v) => v.answer.family === 4)?.answer ?? verdicts[0].answer;
  const pinnedVerdict = classifyIp(pinnedAnswer.address);
  if (!pinnedVerdict.allowed && !(options.allowPrivateForTest && testMode())) {
    throw new SafeFetchError("BLOCKED_IP", pinnedVerdict.reason, rawUrl);
  }

  const hostForHeader = hostname.includes(":") ? `[${hostname}]` : hostname;
  const defaultPort = url.protocol === "https:" ? 443 : 80;
  const hostHeader = port === defaultPort ? hostForHeader : `${hostForHeader}:${port}`;

  emit(options, {
    url: rawUrl,
    allowed: true,
    phase: "resolve",
    ip: pinnedAnswer.address,
    reason: "All resolved IPs validated",
  });

  return {
    url,
    hostname,
    hostHeader,
    port,
    pinned: { address: pinnedAnswer.address, family: pinnedAnswer.family },
    addresses,
  };
}

interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  contentType: string;
}

function requestOnce(
  target: ResolvedTarget,
  options: SafeFetchOptions,
  timeoutMs: number,
): Promise<RawResponse> {
  const isHttps = target.url.protocol === "https:";
  const requestFn = isHttps ? https.request : http.request;
  const method = options.method ?? "GET";
  const headers = validateHeaders(options.headers);
  headers.host = target.hostHeader;
  headers["user-agent"] = headers["user-agent"] ?? "FinderBot/1.0 (+https://github.com/finder-app; research assistant)";
  headers.accept =
    headers.accept ??
    "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,text/plain;q=0.7";
  headers["accept-encoding"] = "identity";
  if (options.body !== undefined && !headers["content-type"]) {
    headers["content-type"] = "application/octet-stream";
  }

  return new Promise<RawResponse>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const req = requestFn(
      {
        protocol: target.url.protocol,
        hostname: target.hostname,
        port: target.port,
        path: `${target.url.pathname}${target.url.search}`,
        method,
        headers,
        agent: false,
        servername: isHttps ? target.hostname : undefined,
        lookup: (_hostname, lookupOptions, callback) => {
          const opts = lookupOptions as { all?: boolean } | number | undefined;
          if (typeof opts === "object" && opts?.all) {
            callback(null, [{ address: target.pinned.address, family: target.pinned.family }] as never);
          } else {
            (callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
              null,
              target.pinned.address,
              target.pinned.family,
            );
          }
        },
        signal: options.signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const responseHeaders: Record<string, string> = {};
        for (const key of ["content-type", "content-length", "location", "cache-control", "last-modified", "etag"]) {
          const value = res.headers[key];
          if (typeof value === "string") responseHeaders[key] = value;
          else if (Array.isArray(value)) responseHeaders[key] = value.join(", ");
        }
        const contentType = responseHeaders["content-type"] ?? "";
        const emptyStatus = status === 204 || status === 304;
        // Redirect responses legitimately carry no content type; their Location
        // is re-validated by safeFetch before the next hop is requested.
        const isRedirect = REDIRECT_CODES.has(status);
        const allowlist = options.allowedContentTypes ?? DEFAULT_ALLOWED_CONTENT_TYPES;
        if (!emptyStatus && !isRedirect && !isAllowedContentType(contentType, allowlist)) {
          res.destroy();
          finish(() =>
            reject(
              new SafeFetchError(
                "CONTENT_TYPE",
                `Content type not allowed: ${contentType || "(missing)"}`,
                target.url.toString(),
              ),
            ),
          );
          return;
        }

        const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            finish(() =>
              reject(
                new SafeFetchError(
                  "TOO_LARGE",
                  `Response exceeded ${maxBytes} bytes`,
                  target.url.toString(),
                ),
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          finish(() =>
            resolve({
              status,
              headers: responseHeaders,
              body: Buffer.concat(chunks),
              contentType,
            }),
          );
        });
        res.on("error", (error) => {
          finish(() =>
            reject(
              new SafeFetchError("NETWORK", `Response error: ${error.message}`, target.url.toString()),
            ),
          );
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy(new Error("timeout"));
    }, Math.max(1, timeoutMs));

    req.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.name === "AbortError" || error.message === "timeout") {
          reject(new SafeFetchError("TIMEOUT", `Request timed out after ${timeoutMs}ms`, target.url.toString()));
        } else if (error.message === "aborted") {
          reject(new SafeFetchError("ABORTED", "Request aborted", target.url.toString()));
        } else {
          reject(new SafeFetchError("NETWORK", `Network error: ${error.message}`, target.url.toString()));
        }
      });
    });

    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

/**
 * The only sanctioned way to make an outbound HTTP(S) request.
 *
 * - http/https only, no credentials, default ports only
 * - all DNS answers validated, connection pinned to a validated IP
 * - redirects re-validated and capped
 * - timeout, size cap, content-type allowlist
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const deadline = started + timeoutMs;
  const redirects: string[] = [];
  let currentUrl = rawUrl;
  let method = options.method ?? "GET";
  let body = options.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new SafeFetchError("TIMEOUT", `Request timed out after ${timeoutMs}ms`, currentUrl);
    }
    const target = await resolveAndValidate(currentUrl, options);
    const response = await requestOnce(target, { ...options, method, body }, remaining);
    redirects.push(target.url.toString());

    if (REDIRECT_CODES.has(response.status) && response.headers.location) {
      if (hop === maxRedirects) {
        throw new SafeFetchError("REDIRECT_LIMIT", `Exceeded ${maxRedirects} redirects`, currentUrl);
      }
      let next: URL;
      try {
        next = new URL(response.headers.location, target.url);
      } catch {
        throw new SafeFetchError("INVALID_REDIRECT", "Redirect location is invalid", target.url.toString());
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        emit(options, {
          url: next.toString(),
          allowed: false,
          phase: "redirect",
          reason: "Redirect to non-HTTP protocol",
        });
        throw new SafeFetchError("BLOCKED_PROTOCOL", "Redirected to a non-HTTP protocol", next.toString());
      }
      emit(options, {
        url: next.toString(),
        allowed: true,
        phase: "redirect",
        reason: `Following ${response.status} redirect`,
      });
      currentUrl = next.toString();
      if (response.status === 303) {
        method = "GET";
        body = undefined;
      }
      continue;
    }

    emit(options, {
      url: target.url.toString(),
      allowed: true,
      phase: "response",
      status: response.status,
      ip: target.pinned.address,
    });

    return {
      status: response.status,
      headers: response.headers,
      contentType: response.contentType,
      body: response.body,
      finalUrl: target.url.toString(),
      redirects,
      durationMs: Date.now() - started,
    };
  }

  throw new SafeFetchError("REDIRECT_LIMIT", `Exceeded ${maxRedirects} redirects`, rawUrl);
}

export async function safeFetchText(rawUrl: string, options: SafeFetchOptions = {}): Promise<{
  text: string;
  status: number;
  contentType: string;
  finalUrl: string;
}> {
  const result = await safeFetch(rawUrl, options);
  return {
    text: result.body.toString("utf8"),
    status: result.status,
    contentType: result.contentType,
    finalUrl: result.finalUrl,
  };
}

export async function safeFetchJson<T = unknown>(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ data: T; status: number; finalUrl: string }> {
  const result = await safeFetch(rawUrl, options);
  let data: T;
  try {
    data = JSON.parse(result.body.toString("utf8")) as T;
  } catch {
    throw new SafeFetchError("CONTENT_TYPE", "Response was not valid JSON", result.finalUrl);
  }
  return { data, status: result.status, finalUrl: result.finalUrl };
}

/**
 * Adapter so SDKs (Anthropic) can be forced through the SSRF-safe fetcher.
 */
export function createSafeFetch(overrides: SafeFetchOptions = {}): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    let body: string | Buffer | undefined;
    if (typeof init?.body === "string") body = init.body;
    else if (init?.body instanceof Uint8Array) body = Buffer.from(init.body);
    const method = (init?.method ?? "GET").toUpperCase() as SafeFetchOptions["method"];
    const result = await safeFetch(url, {
      ...overrides,
      method: method === "HEAD" ? "HEAD" : method === "POST" ? "POST" : "GET",
      headers,
      body,
      timeoutMs: overrides.timeoutMs ?? 60_000,
      maxBytes: overrides.maxBytes ?? 8 * 1024 * 1024,
      maxRedirects: overrides.maxRedirects ?? 2,
    });
    return new Response(new Uint8Array(result.body), {
      status: result.status,
      headers: { "content-type": result.contentType || "application/octet-stream" },
    });
  };
}
