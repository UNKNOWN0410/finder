# OWASP mapping

This maps what Finder implements, and what it does not, against the OWASP Top 10 (2021) and the OWASP Top 10 for LLM Applications (2025). It is a self-assessment, not a certification or a substitute for an independent penetration test.

Status legend: **Implemented** (control exists and is tested), **Partial** (control exists with a documented gap), **Out of scope** (feature does not exist).

## OWASP Top 10 — web application (2021)

| ID | Risk | Status | Control and evidence |
| --- | --- | --- | --- |
| A01 | Broken access control | Implemented | Board roles are resolved server-side per request (`src/lib/boards.ts`); outsiders get 403/404. Sessions and receipts are scoped to the user. Extension tokens are single-use, hashed, expiring and bound to one board. CSRF is a double-submit token plus origin check (`requireCsrf`). Tests: `tests/access-control.test.ts`, `tests/boards.test.ts`. |
| A02 | Cryptographic failures | Implemented | AES-256-GCM for collections/board state; Ed25519 receipts; session and extension tokens stored as SHA-256 hashes; production refuses to start without `DATA_ENCRYPTION_KEY`; cookies are HttpOnly/Secure/SameSite=Lax. Tests: `tests/crypto-receipts.test.ts`. |
| A03 | Injection | Implemented | Prisma parameterises SQL. React escapes rendered text; retrieved HTML is reduced to text, and the output guard strips raw HTML, iframes, `javascript:` links and markdown images. Prompt injection is contained with nonce delimiters and a no-tools/no-secrets summarizer. Tests: `tests/guard.test.ts`, `tests/prompt.test.ts`, `tests/injection.test.ts`. |
| A04 | Insecure design | Implemented | Threat model written first (`THREAT_MODEL.md`); explicit trust boundaries; egress allowlist; per-query budgets; honest limitations. Tests cover budgets and partial failure: `tests/pipeline.test.ts`, `tests/rate-budget.test.ts`. |
| A05 | Security misconfiguration | Implemented | Nonce-based CSP with `strict-dynamic`, HSTS in production, nosniff, frame deny, Referrer-Policy, COOP/CORP, Permissions-Policy. Demo auth is disabled in production. Errors are generic. Tests: `tests/headers.test.ts`. |
| A06 | Vulnerable and outdated components | Partial | Dependabot, CycloneDX SBOM, CodeQL and Semgrep run in CI. `npm run security:audit` fails on any high/critical advisory without a scoped, mitigated, expiring exception. Current exceptions include zod (runtime) and dev-only Prisma/Vitest advisories. Test: `tests/audit-gate.test.ts`. Upgrades are tracked in the README. |
| A07 | Identification and authentication failures | Implemented | OAuth state is hashed and time-limited; opaque session tokens are stored hashed; login is rate limited; production requires GitHub OAuth; CSRF and origin checks protect state changes. Tests: `tests/access-control.test.ts`, `tests/rate-budget.test.ts`. |
| A08 | Software and data integrity failures | Partial | Receipts are signed and hash-chained; the extension ships no remote code; CI builds from a lockfile and produces an SBOM. GitHub Actions are referenced by major tag rather than commit SHA — pinning SHAs is the next hardening step. Tests: `tests/crypto-receipts.test.ts`, `tests/extension.test.ts`. |
| A09 | Security logging and monitoring failures | Implemented | Audit events cover auth, fetch decisions, file scans, receipts, board/collection changes and guard violations. Details are redacted; SQLite triggers block UPDATE/DELETE on `AuditEvent`; `/security` exposes the per-user trail. Tests: `tests/audit-append-only.test.ts`; redaction is exercised there too. |
| A10 | Server-side request forgery | Implemented | `safeFetch` is the only egress path: http(s) only, no credentials, default ports, all DNS answers validated, socket pinned, redirects re-validated and capped, timeout/size/content-type limits, metadata and private ranges blocked including legacy IP forms. Tests: `tests/ip.test.ts`, `tests/safe-fetch.test.ts`; live demo: `npm run security:attack-demo`. |

## OWASP Top 10 for LLM applications (2025)

| ID | Risk | Status | Control and evidence |
| --- | --- | --- | --- |
| LLM01 | Prompt injection | Partial | Retrieved content is wrapped in per-request nonce delimiters, the request tag is escaped, the summarizer has no tools or secrets, and the output guard checks for compromised-model artifacts. A 45-case corpus reports per-category pass rates (`docs/INJECTION_RESULTS.md`). Gap: the harness simulates a fully compromised model; it is not a live-model red-team. |
| LLM02 | Sensitive information disclosure | Partial | The system prompt contains no secrets; output is checked for leak markers and 10-word shingles of the system prompt; audit details are redacted. Gap: retrieved pages and the user query are necessarily sent to the model provider and are subject to that provider's terms. |
| LLM03 | Supply chain | Partial | Lockfile, SBOM, Dependabot, CodeQL, Semgrep, gitleaks and the audit gate. The extension has no remote code and a restrictive CSP. Gap: Actions pinned by tag, not SHA; npm advisories are accepted only with expiry. |
| LLM04 | Data and model poisoning | Partial | Finder does not train or fine-tune models. Retrieved content is untrusted and never treated as instructions. Gap: source trust is a heuristic and can be gamed; there is no provenance attestation for a page's content. |
| LLM05 | Improper output handling | Implemented | The guard removes raw HTML, iframes, `onerror` payloads, `javascript:` URLs and markdown images; URLs must exactly match retrieved sources; React escapes text; exports are plain Markdown/PDF. Tests: `tests/guard.test.ts`, `tests/sanitize.test.ts`. |
| LLM06 | Excessive agency | Implemented | The router classifies only; the synthesizer has no tools, no network access and no write capability. No autonomous actions are possible from model output. Tests: `tests/prompt.test.ts`. |
| LLM07 | System prompt leakage | Implemented | The system prompt holds no secrets; the guard detects verbatim markers and shingle overlap and drops the output. Tests: `tests/guard.test.ts`, `tests/injection.test.ts`. |
| LLM08 | Vector and embedding weaknesses | Out of scope | Finder has no embedding store or RAG index. Search is keyword/provider based. |
| LLM09 | Misinformation | Partial | Every claim must cite a retrieved source; quotes are limited; dates/locations carry confidence labels or `unknown`; receipts expose the evidence trail. Gap: a model can still paraphrase incorrectly, and the trust score is not a truth score. |
| LLM10 | Unbounded consumption | Implemented | Per-query page/summary budgets, token-bucket rate limits, daily usage caps, 2 MB body limits, fetch timeouts/size caps, capped conversations and model output. Tests: `tests/rate-budget.test.ts`, `tests/pipeline.test.ts`, `tests/safe-fetch.test.ts`. |

## What this does not claim

- No ASVS certification, SOC 2, or independent penetration test.
- No formal model red-teaming; the corpus is deterministic and simulated.
- No guarantee that a retrieved page is truthful, current, or not SEO-optimised.
- No cryptographic immutability for logs (triggers only) and no hardware-backed key storage.

If you need a control verified beyond the tests listed here, treat the gap as real until someone demonstrates it.
