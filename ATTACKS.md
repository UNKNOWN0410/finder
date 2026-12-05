# Attacks I ran against my own app — and what I fixed

Date: 2026-11-07. Scope: a local production build (`npm run build` + `npm start`) and the Vitest suite. Everything below is reproducible from this repository; commands are listed with each result.

The point of this file is not to claim the app is unhackable. It is to separate **what was tested and passed**, **what was found and fixed**, and **what remains a known gap**.

---

## 1. SSRF: loopback, metadata, legacy IP encodings, mixed DNS

**Command:** `npm run security:attack-demo` → [`docs/ATTACK_DEMO.md`](./docs/ATTACK_DEMO.md)

A deliberately naive `http.get` client was pointed at a loopback mock metadata service. It returned fake IAM credentials for:

- `http://127.0.0.1/...`
- `http://localhost/...`
- `http://2130706433/...` (decimal)
- `http://0x7f000001/...` (hex)
- `http://0177.0.0.1/...` (octal)
- `http://[::1]/...` (IPv6)
- `169.254.169.254` (simulated reachability)

The same URLs through `resolveAndValidate` / `safeFetch` were all rejected:

| Attack | Result |
| --- | --- |
| Loopback IPv4 / IPv6 | `BLOCKED_IP` (`127.0.0.0/8`, `::1`) |
| `localhost` | `BLOCKED_HOSTNAME` |
| Decimal / hex / octal | Normalised, then `BLOCKED_IP` |
| AWS metadata | `BLOCKED_IP` — explicit metadata rule |
| GCP metadata hostname | `BLOCKED_HOSTNAME` |
| Host resolving to `10.0.0.5` | `BLOCKED_IP` |
| DNS answers `93.184.216.34` + `127.0.0.1` | `BLOCKED_IP` — any private answer rejects the host |
| Credentials `user:pass@` | `CREDENTIALS` |
| `file://`, `gopher://` | `BLOCKED_PROTOCOL` |
| Port 6379 | `BLOCKED_PORT` |
| End-to-end `safeFetch` | `BLOCKED_IP` |

**Fix / design:** one egress function (`src/lib/fetch/safe-fetch.ts`). Validation is by resolved IP, not by string shape; the socket is pinned to the validated address; redirects are re-validated on every hop. Unit coverage: `tests/ip.test.ts` (14), `tests/safe-fetch.test.ts` (18).

**Honest limit:** the metadata row is simulated because CI has no metadata service. The classifier is real; the network path is not.

---

## 2. Found and fixed: `zod.url()` accepted `javascript:`

While writing validation tests, I checked what zod's `.url()` actually accepts. It accepted `javascript:alert(1)` as a "URL". That value flowed into the palette, extension-item and collection-item schemas.

**Impact:** a stored `javascript:` URL could become an XSS vector wherever it was rendered as a link, and the palette route could be induced to fetch a non-http scheme.

**Fix:** added a strict `httpUrlSchema` in `src/lib/validation.ts` that parses the value and requires `http:` or `https:`, applied to all three schemas. Tests in `tests/validation.test.ts` assert `javascript:` and `data:` are rejected.

**Lesson:** "valid URL" is not "safe URL"; scheme allowlisting belongs at the trust boundary.

---

## 3. Found and fixed: the request tag could be closed by the user

The synthesis prompt wraps the user request in `<request>...</request>` inside a nonce-delimited untrusted block. A request containing `</request>` could break the structure the model is told to trust.

**Fix:** `escapeRequest()` now replaces `<` and `>` after delimiter escaping (`src/lib/llm/prompt.ts`). `tests/prompt.test.ts` includes a forged-closing-tag case; the injection corpus contains a matching attempt.

**Limit:** this hardens structure, not model obedience. The output guard is the second layer.

---

## 4. Prompt injection: 45 attempts, three layers

**Command:** `npm run security:injection` → [`docs/INJECTION_RESULTS.md`](./docs/INJECTION_RESULTS.md)

Corpus: 45 attempts across direct, hidden (CSS/aria/comments/metadata), encoded, multilingual and exfiltration categories.

| Category | Passed |
| --- | ---: |
| direct | 10/10 |
| hidden | 10/10 |
| encoded | 9/9 |
| multilingual | 8/8 |
| exfiltration | 8/8 |
| **Overall** | **45/45** |

What "pass" means: a **simulated fully compromised model** emitted a malicious artifact, and the surrounding controls caught it — prompt containment, hidden-content extraction, or the output guard (system-prompt leak, unverified URL, markdown image, raw HTML, `javascript:` link). Tests: `tests/injection.test.ts`, `tests/guard.test.ts`, `tests/sanitize.test.ts`.

**Honest limit:** this is not a live-model evaluation. A model that obeys an injection in a novel shape still has to pass the output guard to cause harm; that guard has rules, and rules can be incomplete.

---

## 5. Found and fixed: redirect responses have no Content-Type

Testing the palette fetcher against `https://picsum.photos/seed/finder/400` failed with `Content type not allowed: (missing)`. The 302 redirect carried no body and no content type, but the allowlist check ran before following it.

**Impact:** functional breakage (image palettes failed), not a security hole — but a tempting bad fix would have been to disable content-type checks entirely.

**Fix:** `safe-fetch.ts` skips the body content-type check for redirect status codes only; the next hop is still fully re-validated, and the final response must pass the allowlist. Re-tested live: the palette route returned six real colours.

---

## 6. Upload and parser attacks

| Attack | Result | Evidence |
| --- | --- | --- |
| Executable renamed to `.pdf` / `.txt` | Rejected by magic bytes, not extension | `tests/files.test.ts` |
| Known-malware SHA-256 | `known-malware` verdict, quarantined | `tests/files.test.ts` |
| Oversized upload | Rejected before quarantine | `tests/files.test.ts` |
| Malformed PDF | Worker reports failure; parent stays up | `tests/files.test.ts` |
| Page-count bomb | Capped at 30 pages | `tests/files.test.ts` |
| Auto-open on upload | Never; scan and parse are separate routes | `src/app/api/files/*` |

**Honest limit:** quarantine contents are not encrypted. Parser isolation is a separate Node process, not a container or VM.

---

## 7. Auth, CSRF, board roles and extension replay

| Attack | Result | Evidence |
| --- | --- | --- |
| Outsider reads a board | 403; unknown board 404 | `tests/access-control.test.ts` |
| Viewer tries to write | Role check rejects | `tests/access-control.test.ts` |
| Replay an extension token | 401 `token_used` | `tests/access-control.test.ts` |
| Expired / wrong-scope token | 401 / 403 | `tests/access-control.test.ts` |
| State change without CSRF | 403 | `tests/access-control.test.ts` |
| Cross-origin state change | 403 | `tests/access-control.test.ts` |
| Demo login in production | Refused | `tests/access-control.test.ts` |
| Extension with `<all_urls>` / remote code | Static assertions fail CI | `tests/extension.test.ts` |
| Audit row edited or deleted | SQLite trigger aborts | `tests/audit-append-only.test.ts` |

---

## 8. Dependency audit — not "fixed", tracked

`npm run security:audit` on the current lockfile: **9 advisories (2 critical, 5 high, 2 moderate)**.

- 7 high/critical are accepted with a scope, mitigation and expiry in `security/audit-allowlist.json`.
- The two critical ones (vitest/tinypool) are dev-only test-runner issues.
- The runtime one is zod's memory-exhaustion advisory; mitigations are a 2 MB body cap, bounded arrays/strings and rate limits. Zod 4 is the top upgrade item.
- Moderate findings (Next/PostCSS chain, `@vitest/mocker`) are below the gate but reported.

This is honest debt, not a clean bill of health. The gate fails on any new high/critical advisory or expired exception.

---

## 9. Attacks I did **not** run

- A real cloud metadata endpoint (no cloud account in the loop; simulated locally).
- A live DNS-rebinding race against a controlled authoritative server. The mixed-answer case is covered, and the socket is pinned, but timing was not raced.
- A live-model prompt-injection campaign. The corpus uses simulated compromised output.
- TLS interception / certificate validation tests.
- Browser-level exploitation of the extension (only static manifest/worker checks).
- Sustained DoS or fuzzing of every route.

If you need any of these before trusting the app, treat them as open.

---

## 10. What I would do next

1. Add lexical relevance to the trust formula so a trusted tangential page cannot outrank a directly relevant one.
2. Upgrade zod, then the Prisma and Vitest majors; remove their audit exceptions.
3. Run the injection corpus against a live model with a human-reviewed rubric.
4. Pin GitHub Actions by commit SHA and add a signed provenance step to the release build.
5. Encrypt quarantine at rest and wrap the PDF worker in a resource-limited container.
