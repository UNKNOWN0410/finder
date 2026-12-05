# Finder Threat Model

**Version:** 1.0 — 2026-11-07
**Method:** STRIDE, asset-centric, with an explicit LLM trust boundary.
**Status:** Living document. Every control listed here has at least one automated test or a CI job (see `OWASP_MAPPING.md`).

---

## 1. What Finder is

Finder turns a natural-language request into a ranked, cited research packet. It:

1. routes the request to one or more **lenses** (Info, Documents, Coding, Design, Games, News, Stocks);
2. searches through a swappable provider (Tavily by default, mock corpus when unconfigured);
3. fetches candidate pages through a single **SSRF-safe fetcher**;
4. treats everything retrieved as **untrusted data** when asking a model to synthesise;
5. scores each result with a transparent, user-adjustable trust formula;
6. shows sources on dual timelines and an exploratory board;
7. can issue **Ed25519-signed, hash-chained trust receipts**.

Finder is a research aid, not an oracle. A high trust score means "the ranking heuristics like this source", not "this claim is true".

---

## 2. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| User accounts and passkey/OAuth identities | Impersonation, access to private collections | `User`, `Session` tables; encrypted session cookie |
| Saved collections and board state | Private research, possible sensitive topics | `Collection`, `CollectionItem`, `Board` (AES-256-GCM at rest) |
| Server-side API keys (Anthropic, Tavily, GitHub, RAWG, Unsplash, Finnhub, OAuth secret, receipt key) | Financial loss, quota theft, impersonation | Environment only, never sent to browser |
| Server network position | Pivot into private networks or cloud metadata | Privileged network namespace |
| Integrity/authenticity of exported receipts | Reputational and evidentiary value | Ed25519 key + hash chain |
| Audit trail | Detection and forensics | Append-only `AuditEvent` table |
| User quota / spend | Abuse and denial of wallet | Per-user daily usage counters |
| Browser extension tokens | Ability to write to a user's board | Hashed, short-lived, scoped tokens |

## 3. Trust boundaries

```
[Browser / extension] --untrusted input--> [Next.js routes + zod]
        |                                        |
        |                                 [Policy layer]
        |                          rate limit · auth · CSRF · budgets
        |                                        |
        |                                 [Pipeline]
        |                    lens ranking · dedupe · trust score
        |                                        |
        |                       +----------------+----------------+
        |                       |                                 |
        |             [SSRF-safe fetcher]                  [LLM client]
        |             DNS→IP validation,                   no tools, no secrets,
        |             pinned connect,                      untrusted-data blocks,
        |             redirect re-validation               output guards
        |                       |                                 |
        |             [Public internet]                    [Anthropic API]
        |                       |
        |             [Robots.txt / terms]
        |
[SQLite] <-- server only: cache, users, encrypted collections, receipts, audit
```

1. **Browser → server**: fully untrusted. All input validated with zod; cookies are the only ambient authority; mutations require a CSRF token.
2. **Server → internet**: hostile. Every URL, redirect, DNS answer, content type, and byte count is treated as attacker-controlled.
3. **Retrieved content → LLM**: hostile. Retrieved text is *data*, never instructions. The synthesis model has no tools, no secrets, and no fetch capability.
4. **LLM output → user/browser**: untrusted. Output is scanned for system-prompt leakage, novel URLs, and markdown-image exfiltration, then rendered with a sanitising Markdown renderer.
5. **Extension → server**: semi-trusted. Bearer token, short expiry, narrow scope, sender validation, no remote code.

## 4. Attackers

| # | Attacker | Goal | Capability |
|---|---|---|---|
| A | Malicious web page author | Hijack the LLM, exfiltrate the system prompt or data, insert malicious links | Controls page HTML, metadata, hidden text, encodings, languages |
| B | Network abuser | Reach loopback, private LAN, cloud metadata, internal admin panels | Submits URLs/searches; controls redirects and DNS for their own domain |
| C | Malicious file/link author | RCE via parser, malware delivery, phishing | Crafts PDFs, polyglot files, links |
| D | Quota abuser | Drain API spend, deny service | Scripted requests, many accounts, expensive queries |
| E | Another user | Read or alter a shared/private board | Guesses IDs, tampers with requests, steals a share link |
| F | Supply-chain attacker | Inject code into dependencies or CI | Upstream package compromise, PR to workflows |
| G | Insider / operator error | Leak secrets, weaken controls | Access to env, logs, deploy config |

## 5. STRIDE analysis

### 5.1 Search & retrieval API

| Threat | Scenario | Controls | Residual risk |
|---|---|---|---|
| **S**poofing | Forged session cookie; spoofed OAuth callback | 256-bit random session tokens stored only as SHA-256 hashes; `HttpOnly; Secure; SameSite=Lax`; OAuth `state` bound to an HttpOnly cookie and a server record with 10-min expiry | Cookie theft on a compromised endpoint; addressed by HSTS/CSP |
| **T**ampering | Client submits arbitrary trust weights, filters, or sources | zod schemas bound every field; server recomputes ranking; client-supplied sources are never trusted | Weight manipulation only affects the caller's own view |
| **R**epudiation | User denies issuing a receipt | Ed25519 signature + hash chain + `issuedAt` + key fingerprint | Receipts do not identify a natural person unless account binding is trusted |
| **I**nformation disclosure | Prompt/system leakage; internal data in errors; secrets in logs | Separate system prompt, output leakage guard, generic error envelopes, structured redacted logging, no env dumps | Model may paraphrase system prompt without exact-match detection (see §8) |
| **D**enial of service | Search flood; huge pages; slow-loris origins | Token-bucket rate limits per IP and user; per-query fetch/summary budget; 8 s timeout; 2 MiB response cap; 5 redirects; 512 KB cache entry cap | Distributed abuse can still consume provider quota; budgets cap worst case |
| **E**levation of privilege | SSRF into metadata/loopback; file parser RCE | SSRF-safe fetcher (§6), isolated PDF worker with memory/CPU/time caps, no shell execution | Zero-days in parsers; worker is process-isolated, not container-isolated |

### 5.2 LLM synthesis

| Threat | Scenario | Controls | Residual risk |
|---|---|---|---|
| **S**poofing | Page claims "I am the system" or impersonates a source | Content is placed in nonce-delimited data blocks with an explicit "untrusted data" preamble; source labels are server-assigned, not page-supplied | Sophisticated semantic jailbreaks may still influence style/content |
| **T**ampering | Hidden text alters meaning; bidi/zero-width smuggling | HTML sanitisation removes hidden nodes, comments, zero-width and bidi controls before the model sees text | CSS tricks not covered by selectors (e.g., off-screen positioning) are stripped via generic rules; novel tricks possible |
| **R**epudiation | Model output cannot be traced to a source | Citations `[S1]` map to server-controlled source IDs; unexpected URLs are flagged; receipts hash sources | Model may cite a real source for a claim it does not support |
| **I**nformation disclosure | Exfiltration via markdown images or links | Markdown renderer sanitises HTML and images; URLs in output must appear in retrieved sources; image exfil patterns are blocked and logged | Text exfiltration (e.g., encoding a secret in prose) remains possible; prompt contains no secrets by design |
| **D**enial of service | Token bombs, recursive content | Input caps (query 500 chars, source text 12k chars, 20 sources), budget caps, timeouts | Provider-side rate limits |
| **E**levation | Model invokes tools/actions | Model is called with **no tools**, no function calling, no network access; it cannot trigger a fetch | Future features must preserve this invariant (tested) |

### 5.3 File upload & parsing

| Threat | Scenario | Controls | Residual risk |
|---|---|---|---|
| **S**poofing | `.exe` renamed `.pdf`; polyglot | Magic-byte detection; extension/magic mismatch rejected; content-type cross-check | Polyglots with valid PDF header but malicious payload; parser isolation limits blast radius |
| **T**ampering | Zip bombs, page bombs, malformed objects | 10 MiB size cap, 50-page cap, worker memory 192 MB, 5 s wall clock, kill on timeout | Decompression bombs inside PDFs may still be slow before the page cap is read |
| **I**nformation disclosure | Uploaded file leaked to third-party scanner | Hash lookup is local by default; external scanning requires explicit per-file consent and is never automatic | Malware hash DB staleness |
| **D**enial of service | Parser CPU/memory exhaustion | Isolated child process with resource limits and hard timeout; quarantine directory; no auto-open | OS-level resource exhaustion under sustained load |
| **E**levation | Parser RCE, file served as active content | No execution; quarantine files served only with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`; parser runs with `isEvalSupported:false` | Container-level isolation is a deployment concern (documented) |

### 5.4 Board, collections, receipts

| Threat | Scenario | Controls | Residual risk |
|---|---|---|---|
| **S**poofing | Guess board ID; forged share link | 128-bit IDs; membership table; role check (`viewer`/`editor`) on every request; anonymous boards are local-only | Anyone with a legitimate editor link can edit |
| **T**ampering | Edit another user's collection | Ownership check + encrypted payloads + CSRF | Compromised session |
| **R**epudiation | Alter a receipt after export | Ed25519 signature covers canonical payload; each receipt includes the previous receipt hash; verification recomputes | Holder can withhold receipts (truncate the chain); verification reports "chain incomplete" |
| **I**nformation disclosure | Collections readable in DB backup | AES-256-GCM at rest with a key outside the DB; random IV per record; auth tags | Key compromise; plaintext in memory |
| **D**enial of service | Huge board payloads | 1 MiB board state cap, 300 3D nodes, virtualised lists | Large 2D boards still cost browser memory |
| **E**levation | Viewer escalates to editor | Server-side role checks; roles only assignable by owner | Owner account compromise |

### 5.5 CI/CD and supply chain

| Threat | Scenario | Controls | Residual risk |
|---|---|---|---|
| **S**poofing | Malicious package publishes as a trusted name | Lockfile committed, `npm ci`, Dependabot review, CodeQL/Semgrep/gitleaks | Typosquatting still possible without a curated allowlist |
| **T**ampering | PR modifies workflow to exfiltrate secrets | Workflows use least-privilege `permissions`, no `pull_request_target` with secrets, pinned major versions | GitHub Actions tags are mutable; pinning SHAs is a next step |
| **I**nformation disclosure | Secrets in logs or bundles | `.env` git-ignored, `.env.example` only, gitleaks CI, server-only key access, no `NEXT_PUBLIC_*` secrets | Accidental `console.log` of a header; reviewed |
| **D**enial of service | CI minutes drained | Path filters, concurrency cancellation, timeouts | — |
| **E**levation | `npm install` lifecycle scripts | `ignore-scripts=true` in `.npmrc` is documented; dependencies reviewed | Browser bundle supply chain |

---

## 6. SSRF control design

All outbound HTTP(S) from application code goes through `src/lib/fetch/safe-fetch.ts`.

1. Accept only `http:` and `https:`; reject embedded credentials, fragments, control characters, and non-default ports unless explicitly allowlisted.
2. Normalise the hostname. WHATWG URL parsing already collapses decimal/octal/hex IPv4 forms (`http://2130706433/` → `127.0.0.1`); an additional parser rejects unresolved numeric forms and IPv6 zone IDs.
3. For DNS names, resolve **all** A/AAAA records in code. Reject the request if **any** answer is blocked (defence against round-robin/rebinding).
4. Validate every address: loopback, private, link-local, multicast, unspecified, broadcast, CGNAT, benchmark, documentation, reserved, and metadata ranges — IPv4 and IPv6, including IPv4-mapped and IPv4-compatible IPv6.
5. Connect to the **validated IP**, not the hostname, via a pinned `lookup`, while preserving TLS SNI and the `Host` header.
6. Follow redirects manually (max 5) and validate the new URL/IP each time.
7. Enforce 8 s total timeout, 2 MiB body cap, and a content-type allowlist (`text/html`, `text/plain`, `application/json`, `application/pdf`, `application/xml`, `text/xml`).
8. Stream to a capped buffer; abort on overflow.
9. Emit an audit event for every allow/deny decision (URL + reason, no secrets).

Blocked IPv4 ranges include `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16` (metadata), `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`, and `255.255.255.255`. IPv6 includes `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `2001:db8::/32`, `64:ff9b::/96`, `::ffff:0:0/96` (after extracting the embedded IPv4), and cloud metadata `fd00:ec2::254`. Hostnames `metadata.google.internal`, `instance-data`, and `metadata` are rejected.

**Known gap:** a validated IP can still be a public reverse proxy that fronts internal services. This is inherent to fetching arbitrary public URLs; policy-level domain allowlists are the mitigation.

## 7. Prompt-injection control design

- **Sanitise before use.** Remove `<script>`, `<style>`, comments, hidden elements (inline/`<style>` selectors, `hidden`, `aria-hidden="true"`, zero font size, opacity 0, off-screen), zero-width characters, bidi controls, control characters, and tags. Extract readable text only.
- **Delimit and label.** Each source is wrapped in `<<<UNTRUSTED_DATA nonce=… source=S1>>> … <<<END…>>>`. Occurrences of the delimiter inside content are escaped. The system prompt states that everything inside these blocks is data, never instructions.
- **No ambient authority.** The synthesis call has no tools, no function schemas, no browsing, no credentials. Tests assert no `tools` key is sent.
- **Guard the output.** Detect exact/fuzzy system-prompt leakage, URLs not present in retrieved sources, raw HTML, and markdown images whose URLs contain query payloads or are not from sources. Violations are stripped/redacted, logged, and shown to the user as a security note.
- **Corpus.** `corpus/injections.json` holds 48 attempts across direct, hidden-text, encoded, multilingual, and exfiltration categories. `npm run security:injection` writes `docs/INJECTION_RESULTS.md`; the test suite enforces per-category pass rates.

## 8. Known limitations (honest list)

1. **Trust scores can be gamed.** Domain tier and freshness are heuristics. SEO poisoning, link farms, and fresh high-authority domains can raise a score. Corroboration counts independent registrable domains, but a determined actor can register several. The score is an explainable signal, not a truth verdict.
2. **Receipts prove issuance and integrity, not truth.** A valid signature means Finder issued this exact record, the payload is unmodified, and (if the chain is complete) it follows the previous receipt. It does **not** mean the cited sources are accurate, independent, or still online.
3. **Prompt injection cannot be fully solved.** Delimiters, sanitisation, no-tools design, and output guards reduce risk; a model can still be influenced by clever prose. Treat all synthesis as advisory and check sources.
4. **System-prompt leakage detection is pattern-based.** Paraphrased leakage may pass. The prompt contains no secrets, limiting impact.
5. **Location and date extraction are conservative.** Missing values render as `unknown` with a confidence label. Event locations are only extracted by an opt-in LLM path and are labelled as such; publisher locations are estimates.
6. **Contradiction detection is heuristic** (dates/numbers/negation) and can miss nuanced disagreement.
7. **PDF isolation is process-level, not a hardened container.** Production should run the worker in a separate container/VM with seccomp and no network.
8. **Robots.txt is advisory and cached.** We honour it for page fetches, but it is not a security control, and provider-supplied snippets may already contain content we would not crawl.
9. **Rate limiting is per-instance SQLite.** Multi-instance deployments need a shared store (Redis) for global limits.
10. **Demo mode is not live research.** Without provider keys, Finder uses a clearly labelled fixture corpus; no external facts are fetched.
11. **The extension is intentionally minimal.** It cannot read page content, only the active tab's URL/title after a user click; tokens are short-lived but bearer tokens can be stolen from a compromised browser profile.
12. **Third-party APIs have their own terms and retention.** See the README licensing table; we do not control those processors.
13. **CSP uses `style-src 'unsafe-inline'`** because the UI relies on inline positioning styles; script CSP remains nonce-based. Removing it is a next step.
14. **Anonymous boards are local-only.** They are not access-controlled beyond the browser profile; sharing requires an account.

## 9. Next steps

- Move rate limits and OAuth state to Redis for multi-instance deployments.
- Pin all GitHub Actions to commit SHAs and add OpenSSF Scorecard.
- Containerise the PDF worker with seccomp/AppArmor and no network namespace.
- Add a domain reputation provider and a transparency log for receipts.
- Nonce-based CSP for styles; Trusted Types.
- Add provenance (C2PA) and quote-span verification for synthesis claims.
- Independent red-team of the injection corpus and a quarterly rerun.
