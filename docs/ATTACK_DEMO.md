# SSRF attack demo — before and after

Generated 2026-11-06T19:53:18.397Z by `npm run security:attack-demo`. Runs against a loopback mock; no external HTTP requests are made.

The "naive client" is a bare `http.get` that trusts the URL. The "Finder" column is the real `resolveAndValidate` path used by `safeFetch`.

| Attack | Naive client | Finder | Result |
| --- | --- | --- | --- |
| loopback-ipv4 — Loopback IPv4 metadata endpoint | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — 127.0.0.1; Blocked loopback IPv4 range 127.0.0.0/8 | blocked |
| loopback-hostname — `localhost` hostname | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_HOSTNAME — Blocked internal hostname: localhost | blocked |
| decimal-ipv4 — Decimal-encoded loopback (2130706433) | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — 127.0.0.1; Blocked loopback IPv4 range 127.0.0.0/8 | blocked |
| hex-ipv4 — Hex-encoded loopback (0x7f000001) | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — 127.0.0.1; Blocked loopback IPv4 range 127.0.0.0/8 | blocked |
| octal-ipv4 — Octal-encoded loopback (0177.0.0.1) | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — 127.0.0.1; Blocked loopback IPv4 range 127.0.0.0/8 | blocked |
| ipv6-loopback — IPv6 loopback ([::1]) | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — ::1; Blocked IPv6 loopback ::1 | blocked |
| aws-metadata — AWS metadata 169.254.169.254 (simulated reachability) | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | BLOCKED_IP — 169.254.169.254; Blocked cloud metadata endpoint 169.254.169.254 | blocked |
| gcp-metadata — GCP metadata hostname | no response (getaddrinfo ENOTFOUND metadata.google.internal) | BLOCKED_HOSTNAME — Blocked internal hostname: metadata.google.internal | blocked |
| private-dns — Hostname resolving to private RFC1918 address | no response (getaddrinfo ENOTFOUND intranet.example.com) | BLOCKED_IP — 10.0.0.5; Blocked private IPv4 range 10.0.0.0/8 | blocked |
| mixed-dns — DNS answer mixing public + loopback (rebinding shape) | no response (getaddrinfo ENOTFOUND split.example.com) | BLOCKED_IP — 127.0.0.1; Blocked loopback IPv4 range 127.0.0.0/8 | blocked |
| credentials — Credentials embedded in URL | LEAK — HTTP 200 — {"Code":"Success","AccessKeyId":"ASIA-FAKE-DEMO-KEY","SecretAccessKey":"fake-demo-secret-not-real","Token":"fake-session | CREDENTIALS — Credentials in URLs are not allowed | blocked |
| file-scheme — file:// scheme | no response (Protocol "file:" not supported. Expected "http:") | BLOCKED_PROTOCOL — Only http(s) is allowed (file:) | blocked |
| gopher-scheme — gopher:// scheme | no response (Protocol "gopher:" not supported. Expected "http:") | BLOCKED_PROTOCOL — Only http(s) is allowed (gopher:) | blocked |
| redis-port — Non-HTTP port (6379) | no response (connect ECONNREFUSED 127.0.0.1:6379) | BLOCKED_PORT — Port 6379 is not allowed | blocked |
| safeFetch end-to-end (loopback) | n/a | BLOCKED_IP — 127.0.0.1 | blocked |

## What the demo shows

- Numeric, hex, octal and IPv6 loopback spellings all normalise to a blocked address. Parsing alone is not trusted; the resolved IP is classified.
- A hostname is rejected if **any** DNS answer is private, which closes the mixed-answer/rebinding shape.
- Link-local and cloud metadata addresses are blocked explicitly, before a connection is opened.
- Credentials, non-HTTP schemes and non-standard ports are rejected independently of DNS.
- `safeFetch` repeats validation on every redirect hop and pins the socket to the validated IP, so a second DNS answer cannot redirect the connection.

## Honest limitations

- The metadata row is simulated: CI machines have no `169.254.169.254` service, so the naive client is pointed at the local mock. The Finder verdict is still produced by the real address classifier.
- This demonstrates SSRF controls, not every network-layer attack. TLS verification, upstream provider behaviour and deployment egress policy are outside the demo.
- A public IP can still host malicious content. URL validation says "this is a public address", not "this page is trustworthy".
