# Security policy

Finder handles untrusted web content, untrusted files, model output and user accounts. Security reports are welcome and will be taken seriously.

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` (current `main`) | Yes |
| Older snapshots / forks | No — re-test against `main` |

## Reporting a vulnerability

**Do not open a public issue for a suspected vulnerability.** Use the repository's **private security advisory** feature (GitHub → Security → Advisories → "Report a vulnerability"). If you received this code outside GitHub, send the report privately to the maintainer who provided it.

Please include:

- affected route, file or component, and the commit/version;
- a minimal reproduction (request, payload, or steps);
- impact: what an attacker gains, and what preconditions are required;
- whether the issue affects a default demo install or only a configured deployment;
- any suggested fix, if you have one.

Do not include real user data, live credentials, or third-party personal information. Use synthetic accounts and local data.

## What to expect

| Stage | Target |
| --- | --- |
| Acknowledgement | 72 hours |
| Initial triage and severity | 7 days |
| Fix or mitigation plan | 30 days for high/critical, 90 days for others |
| Public disclosure | After a fix ships, coordinated with you |

These are targets, not guarantees. If a report is out of scope, you will get a short explanation rather than silence.

## In scope

- SSRF or egress bypass through `safeFetch`, including redirects, DNS rebinding, legacy IP encodings and content-type tricks.
- Prompt-injection paths that cause the synthesis model to leak its system prompt, emit unverified URLs, fetch resources, or render attacker HTML/markdown images.
- Auth, session, CSRF, OAuth state, board-role or extension-token flaws.
- Stored/reflected XSS, CSP bypasses, and unsafe rendering of retrieved content.
- File-upload parser escapes, quarantine bypass, or PDF worker compromise.
- Encryption, receipt signature/chain, or key-handling flaws.
- Secret leakage in logs, audit details, exports or error messages.
- Supply-chain issues in code that ships in this repository.

## Out of scope

- Volumetric DoS, spam, or social engineering.
- Vulnerabilities in third-party APIs, feeds or model providers (report those upstream; tell us if Finder's use makes it worse).
- Demo-mode limitations that are clearly labelled, unless they cross a security boundary.
- Missing hardening with no demonstrated impact (please still send it; it may be triaged as low).
- Findings that require a compromised host, database administrator, or browser extension with full local access — these are documented limitations, not surprise boundaries.

## Safe harbour

Good-faith research is welcome. Please:

- test only against your own local instance and accounts;
- do not access, modify or exfiltrate other people's data;
- do not run destructive load tests or automated scanners against a shared deployment;
- give us reasonable time to fix before publishing.

We will not pursue legal action for research that follows these rules.

## Deployment checklist

Before exposing Finder to the internet:

1. Set `NODE_ENV=production`, `APP_URL` to the real HTTPS origin, and a strong `DATA_ENCRYPTION_KEY`.
2. Provide `RECEIPT_PRIVATE_KEY_PEM_B64`; back it up offline. Losing it breaks receipt continuity; leaking it lets someone forge receipts.
3. Disable demo auth (`ALLOW_DEMO_AUTH` is already ignored in production) and configure GitHub OAuth.
4. Rotate all API keys; never reuse the CI placeholder key.
5. Put an outbound egress policy in front of the app (allow only the search/model/API hosts you use). `safeFetch` blocks internal targets, but defence in depth is cheaper than a mistake.
6. Keep `data/` off backups that leave your trust boundary, or encrypt backups: collections and boards are encrypted at rest, file quarantine is not.
7. Restrict database access. The append-only audit triggers stop application-level tampering; a DB administrator can drop them.
8. Review the API terms table in the README (NewsAPI's free plan is not a production licence; Finnhub data cannot be redistributed).
9. Run `npm test`, `npm run typecheck`, `npm run security:audit` and `npm run build` on the exact commit you deploy.
10. Serve over HTTPS with HSTS; do not terminate TLS in a way that strips security headers.

## Secret handling

- Secrets live in `.env` (git-ignored) and `.env.example` contains placeholders only.
- The audit helper redacts token-like strings and URL query strings before writing.
- Error responses do not echo provider bodies or stack traces.
- The extension receives a single-use, short-lived, board-scoped token — never a session cookie.

## Known security limitations

These are deliberate, documented boundaries; see [THREAT_MODEL.md](./THREAT_MODEL.md) and [ATTACKS.md](./ATTACKS.md).

- Trust scores are heuristic and can be gamed by SEO; a receipt proves issuance, not truth.
- The injection harness uses a simulated compromised model, not a live model.
- Audit immutability is trigger-based, not cryptographic.
- The extension host permission is limited to localhost by default; a deployment must edit it deliberately.
- Dependency advisories are accepted only with a scope, mitigation and expiry in `security/audit-allowlist.json`.
