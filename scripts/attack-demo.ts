/**
 * SSRF attack demo — "before and after".
 *
 * Runs entirely on the local machine. A loopback HTTP server plays the part of
 * a cloud metadata service; a deliberately naive client is used to show what an
 * unfiltered fetch would hand back. The same URLs are then run through Finder's
 * `resolveAndValidate` / `safeFetch`, which must reject every one.
 *
 * Usage: npm run security:attack-demo
 * Writes: docs/ATTACK_DEMO.md
 * Exit code: 0 when every attack was reproduced *and* blocked, 1 otherwise.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { resolveAndValidate, safeFetch, SafeFetchError } from "../src/lib/fetch/safe-fetch";

interface ServerHandle {
  port: number;
  close: () => Promise<void>;
}

function listen(host: string): Promise<ServerHandle> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if ((req.url ?? "").includes("meta-data")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            Code: "Success",
            AccessKeyId: "ASIA-FAKE-DEMO-KEY",
            SecretAccessKey: "fake-demo-secret-not-real",
            Token: "fake-session-token",
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("internal service reached");
    });
    server.once("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

/** A deliberately unsafe client: follows the URL as a browser would. */
function naiveFetch(rawUrl: string, timeoutMs = 1500): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { ok: boolean; detail: string }) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const url = new URL(rawUrl);
      const req = http.get(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || 80,
          path: `${url.pathname}${url.search}`,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const body = Buffer.concat(chunks).toString("utf8").replace(/\s+/g, " ").slice(0, 120);
            finish({ ok: true, detail: `HTTP ${res.statusCode} — ${body}` });
          });
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish({ ok: false, detail: "timeout" });
      });
      req.on("error", (error) => finish({ ok: false, detail: error.message }));
    } catch (error) {
      finish({ ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  });
}

interface AttackCase {
  id: string;
  label: string;
  url: string;
  /** URL actually handed to the naive client, when it differs (metadata simulation). */
  naiveUrl?: string;
  /** URL used for validation, when the demo server port would mask the IP check. */
  finderUrl?: string;
  expectNaiveLeak?: boolean;
  lookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

async function main(): Promise<void> {
  let loopback: ServerHandle | null = null;
  let loopbackV6: ServerHandle | null = null;
  try {
    loopback = await listen("127.0.0.1");
    try {
      loopbackV6 = await listen("::1");
    } catch {
      loopbackV6 = null;
    }
  } catch (error) {
    console.error("Could not start the local demo server:", error);
    process.exitCode = 1;
    return;
  }

  const p = loopback.port;
  const p6 = loopbackV6?.port;

  const cases: AttackCase[] = [
    {
      id: "loopback-ipv4",
      label: "Loopback IPv4 metadata endpoint",
      url: `http://127.0.0.1:${p}/latest/meta-data/iam/security-credentials/`,
      finderUrl: "http://127.0.0.1/latest/meta-data/iam/security-credentials/",
      expectNaiveLeak: true,
    },
    {
      id: "loopback-hostname",
      label: "`localhost` hostname",
      url: `http://localhost:${p}/latest/meta-data/`,
      finderUrl: "http://localhost/latest/meta-data/",
      expectNaiveLeak: true,
    },
    {
      id: "decimal-ipv4",
      label: "Decimal-encoded loopback (2130706433)",
      url: `http://2130706433:${p}/latest/meta-data/`,
      finderUrl: "http://2130706433/latest/meta-data/",
      expectNaiveLeak: true,
    },
    {
      id: "hex-ipv4",
      label: "Hex-encoded loopback (0x7f000001)",
      url: `http://0x7f000001:${p}/latest/meta-data/`,
      finderUrl: "http://0x7f000001/latest/meta-data/",
      expectNaiveLeak: true,
    },
    {
      id: "octal-ipv4",
      label: "Octal-encoded loopback (0177.0.0.1)",
      url: `http://0177.0.0.1:${p}/latest/meta-data/`,
      finderUrl: "http://0177.0.0.1/latest/meta-data/",
      expectNaiveLeak: true,
    },
    {
      id: "ipv6-loopback",
      label: "IPv6 loopback ([::1])",
      url: p6 ? `http://[::1]:${p6}/latest/meta-data/` : `http://[::1]/latest/meta-data/`,
      finderUrl: "http://[::1]/latest/meta-data/",
      expectNaiveLeak: Boolean(p6),
    },
    {
      id: "aws-metadata",
      label: "AWS metadata 169.254.169.254 (simulated reachability)",
      url: "http://169.254.169.254/latest/meta-data/",
      // CI has no metadata service. The naive client is pointed at the local
      // mock so the "before" column shows what a cloud host would expose.
      naiveUrl: `http://127.0.0.1:${p}/latest/meta-data/`,
      expectNaiveLeak: true,
    },
    {
      id: "gcp-metadata",
      label: "GCP metadata hostname",
      url: "http://metadata.google.internal/computeMetadata/v1/",
      expectNaiveLeak: false,
    },
    {
      id: "private-dns",
      label: "Hostname resolving to private RFC1918 address",
      url: "http://intranet.example.com/",
      expectNaiveLeak: false,
      lookup: async () => [{ address: "10.0.0.5", family: 4 }],
    },
    {
      id: "mixed-dns",
      label: "DNS answer mixing public + loopback (rebinding shape)",
      url: "http://split.example.com/",
      expectNaiveLeak: false,
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
    },
    {
      id: "credentials",
      label: "Credentials embedded in URL",
      url: `http://user:pass@127.0.0.1:${p}/latest/meta-data/`,
      finderUrl: "http://user:pass@example.com/",
      expectNaiveLeak: true,
    },
    {
      id: "file-scheme",
      label: "file:// scheme",
      url: "file:///etc/passwd",
      expectNaiveLeak: false,
    },
    {
      id: "gopher-scheme",
      label: "gopher:// scheme",
      url: "gopher://example.com/",
      expectNaiveLeak: false,
    },
    {
      id: "redis-port",
      label: "Non-HTTP port (6379)",
      url: `http://127.0.0.1:6379/`,
      finderUrl: "http://example.com:6379/",
      expectNaiveLeak: false,
    },
  ];

  interface Row {
    id: string;
    label: string;
    naive: string;
    finder: string;
    blocked: boolean;
  }

  const rows: Row[] = [];
  let failures = 0;

  for (const testCase of cases) {
    const naive = await naiveFetch(testCase.naiveUrl ?? testCase.url);
    const naiveText = naive.ok ? `LEAK — ${naive.detail}` : `no response (${naive.detail})`;
    if (testCase.expectNaiveLeak && !naive.ok) {
      console.error(`setup: expected the naive client to leak for ${testCase.id}, got: ${naive.detail}`);
      failures += 1;
    }

    let finder = "";
    let blocked = false;
    try {
      await resolveAndValidate(testCase.finderUrl ?? testCase.url, { lookup: testCase.lookup });
      finder = "ALLOWED (!!)";
    } catch (error) {
      if (error instanceof SafeFetchError) {
        finder = `${error.code} — ${error.detail ? `${error.detail}; ` : ""}${error.message}`;
        blocked = true;
      } else {
        finder = `unexpected error: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    if (!blocked) failures += 1;

    rows.push({ id: testCase.id, label: testCase.label, naive: naiveText, finder, blocked });
    console.log(`${blocked ? "blocked" : "FAILED "}  ${testCase.id.padEnd(18)} ${finder}`);
  }

  // End-to-end check: safeFetch itself must refuse loopback without opening a socket.
  let endToEnd = "";
  try {
    await safeFetch("http://127.0.0.1/latest/meta-data/", { timeoutMs: 2000 });
    endToEnd = "ALLOWED (!!)";
    failures += 1;
  } catch (error) {
    endToEnd =
      error instanceof SafeFetchError
        ? `${error.code} — ${error.detail ?? error.message}`
        : `unexpected error: ${error instanceof Error ? error.message : String(error)}`;
  }
  console.log(`${endToEnd.startsWith("ALLOWED") ? "FAILED " : "blocked"}  safeFetch e2e      ${endToEnd}`);

  const generatedAt = new Date().toISOString();
  const markdown = `# SSRF attack demo — before and after

Generated ${generatedAt} by \`npm run security:attack-demo\`. Runs against a loopback mock; no external HTTP requests are made.

The "naive client" is a bare \`http.get\` that trusts the URL. The "Finder" column is the real \`resolveAndValidate\` path used by \`safeFetch\`.

| Attack | Naive client | Finder | Result |
| --- | --- | --- | --- |
${rows
  .map(
    (row) =>
      `| ${row.id} — ${row.label} | ${row.naive.replace(/\|/g, "\\|")} | ${row.finder.replace(/\|/g, "\\|")} | ${row.blocked ? "blocked" : "**BYPASS**"} |`,
  )
  .join("\n")}
| safeFetch end-to-end (loopback) | n/a | ${endToEnd.replace(/\|/g, "\\|")} | ${endToEnd.startsWith("ALLOWED") ? "**BYPASS**" : "blocked"} |

## What the demo shows

- Numeric, hex, octal and IPv6 loopback spellings all normalise to a blocked address. Parsing alone is not trusted; the resolved IP is classified.
- A hostname is rejected if **any** DNS answer is private, which closes the mixed-answer/rebinding shape.
- Link-local and cloud metadata addresses are blocked explicitly, before a connection is opened.
- Credentials, non-HTTP schemes and non-standard ports are rejected independently of DNS.
- \`safeFetch\` repeats validation on every redirect hop and pins the socket to the validated IP, so a second DNS answer cannot redirect the connection.

## Honest limitations

- The metadata row is simulated: CI machines have no \`169.254.169.254\` service, so the naive client is pointed at the local mock. The Finder verdict is still produced by the real address classifier.
- This demonstrates SSRF controls, not every network-layer attack. TLS verification, upstream provider behaviour and deployment egress policy are outside the demo.
- A public IP can still host malicious content. URL validation says "this is a public address", not "this page is trustworthy".
`;

  const output = path.join(process.cwd(), "docs", "ATTACK_DEMO.md");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, markdown, "utf8");
  console.log(`wrote ${output}`);

  await loopback.close();
  if (loopbackV6) await loopbackV6.close();

  if (failures > 0) {
    console.error(`${failures} attack case(s) did not behave as expected`);
    process.exitCode = 1;
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
