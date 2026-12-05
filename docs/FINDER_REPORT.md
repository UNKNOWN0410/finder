# Finder — Build and Operations Report

**Version:** 1.0.0  
**Report date:** 2026-11-07  
**Verified against:** the working tree at `D:\cyber dump\finder` (production build, full test suite, security scripts)

This document describes what was built, how each part works, how to run and operate it, what has been verified, and what is deliberately still missing. It is written to be read end-to-end by someone who has never seen the repository, and to be used as an operator runbook afterwards.

---

## Contents

1. [Executive summary](#1-executive-summary)
2. [What is built](#2-what-is-built)
3. [How it works](#3-how-it-works)
4. [Security architecture](#4-security-architecture)
5. [Verification and evidence](#5-verification-and-evidence)
6. [How to operate](#6-how-to-operate)
7. [Configuration reference](#7-configuration-reference)
8. [Troubleshooting](#8-troubleshooting)
9. [Known limitations and next steps](#9-known-limitations-and-next-steps)
10. [Repository map](#10-repository-map)

---

## 1. Executive summary

Finder is a security-first universal research assistant built as a real Next.js application, not a mockup. A user asks a question in plain language. Finder:

1. Routes the question to one or more of seven research lenses (Info, Documents, Coding, Design, Games, News, Stocks).
2. Searches through a swappable provider, fetching pages through one hardened fetcher.
3. Extracts and sanitises page text, removes hidden prompt-injection payloads, and ranks every result with a transparent trust score.
4. Shows the ranked sources, a dual timeline (discovery date vs publication date/location), an optional synthesis, and a "why this rank?" breakdown.
5. Lets the user save sources to encrypted collections, compare them, refine the query, send them to a live board, export Markdown/PDF, and issue a signed trust receipt.

The repository ships with:

- **215 automated tests across 25 test files**, all passing.
- A **45-case prompt-injection corpus** passing 45/45.
- A **15-case SSRF attack demo** blocking 15/15.
- **Signed Ed25519 trust receipts** with a per-user hash chain and a public `/verify` page.
- An **append-only audit log** enforced by SQLite triggers.
- A **Manifest V3 Chrome extension** for "send to board".
- CI workflows for CodeQL, Semgrep, gitleaks, dependency gating, SBOM, ZAP baseline, typecheck, tests and build.

Everything runs locally with SQLite. No cloud account is required. With no API keys, Finder runs in a clearly labelled demo mode rather than pretending to be live.

---

## 2. What is built

### 2.1 Delivery phases

The build followed five gated phases. Each phase was required to run and pass its tests before the next began.

| Phase | Scope | Status | Primary evidence |
| --- | --- | --- | --- |
| 1 | Core research pipeline, seven lenses, trust ranking, timelines, board, collections | Complete | `tests/pipeline.test.ts`, `tests/trust.test.ts`, `tests/boards.test.ts` |
| 2 | SSRF-safe fetching, prompt-injection defence, file handling, CI/CD, security docs | Complete | `tests/safe-fetch.test.ts`, `tests/injection.test.ts`, `tests/files.test.ts`, `docs/ATTACK_DEMO.md` |
| 3 | Dual timelines, board sync and 3D, compare, refine, export | Complete | `tests/boards.test.ts`, `tests/url-export.test.ts`, `tests/palette.test.ts` |
| 4 | Auth, CSRF, rate limits, roles, encrypted collections, receipts, audit, extension | Complete | `tests/access-control.test.ts`, `tests/crypto-receipts.test.ts`, `tests/audit-append-only.test.ts`, `tests/extension.test.ts` |
| 5 | Coding/Design/Games/News/Stocks providers and live pricing | Complete | `tests/providers.test.ts`, `tests/stocks.test.ts`, `tests/stocks-stream.test.ts`, `tests/stock-ticker.test.ts` |

### 2.2 User-facing surfaces

| Route | What the user gets |
| --- | --- |
| `/` | Search box, router/lens display, budget usage, synthesis, dual timeline, ranked source cards, compare tray, refine form |
| `/board/[id]` | Board in its own window with clusters, tags, links, drag, search and optional lazy 3D view |
| `/collections` | Encrypted saved collections, search, tagging and Markdown/PDF export |
| `/security` | Append-only audit trail and security posture summary |
| `/files` | Upload scanning, quarantine records, isolated PDF text extraction |
| `/verify` | Paste receipt JSON to verify signature and hash chain; see key fingerprint and own receipts |
| `/extension` | Mint a short-lived, single-use, board-scoped token for the browser extension |
| `/login` | GitHub OAuth, plus demo login outside production when explicitly enabled |

### 2.3 Lenses and providers

Each lens lives in `src/lenses/<id>/index.ts` and exposes `sources()`, `rank()`, a card component reference and a router description.

| Lens | What it is for | Providers / sources |
| --- | --- | --- |
| Info | General research, explanations, primary references | Tavily or labelled fixture corpus; page fetching |
| Documents | Reports and PDFs | Same web search restricted/boosted for documents and PDFs |
| Coding | Libraries, frameworks, security guidance | Web search + GitHub repository search (optional token) |
| Design | Images, palettes, licences | Unsplash (optional key) + web search; server-side palette extraction |
| Games | Game metadata | RAWG (optional key) + web search |
| News | Current reporting | Web search + NewsAPI (optional) + configured RSS/Atom feeds |
| Stocks | Quotes and market context | Finnhub REST; optional Finnhub WebSocket transport; delay label and not-financial-advice note |

Provider behaviour is honest about keys:

- Missing `TAVILY_API_KEY` → mock provider with the labelled fixture corpus and `demoMode: true`.
- Missing optional lens keys → that provider is skipped; the lens still works with web search.
- Every lens uses `Promise.allSettled` and merges results, so one failing provider does not take down a search.

### 2.4 API surface

All routes are server-side. Mutating routes validate input with zod, check the session, and enforce CSRF plus origin checks. High-cost entry points — search, upload scan, palette, board/collection creation, receipts, extension writes and streams — additionally apply rate limits. Every response carries the hardening headers described in section 4.

| Method and route | Purpose |
| --- | --- |
| `POST /api/search` | NDJSON event stream: `router` → `lens` → `progress` → `sources` → `synthesis` → `done` |
| `POST /api/files/scan` | Size cap, magic-byte check, hash reputation, quarantine; never auto-opens |
| `POST /api/files/[id]/parse` | PDF text extraction in an isolated worker process |
| `GET /api/palette` | Server-side image palette extraction with SSRF-safe fetch |
| `GET/POST /api/collections` | List and create encrypted collections |
| `GET/PATCH/DELETE /api/collections/[id]` | Read, rename, delete a collection |
| `POST /api/collections/[id]/items` | Add an item (payload encrypted) |
| `DELETE /api/collections/[id]/items/[itemId]` | Remove an item |
| `GET /api/collections/[id]/export?format=pdf` | Markdown or PDF export |
| `GET/POST /api/boards` | List and create boards |
| `GET/PATCH/DELETE /api/boards/[id]` | Read, update and delete board state |
| `GET/POST/DELETE /api/boards/[id]/members` | List, add or remove viewer/editor members |
| `POST /api/receipts` | Issue a signed receipt |
| `GET /api/receipts` | List the signed-in user's receipts |
| `GET /api/receipts/[id]` | Read a single receipt |
| `GET /api/receipts/pubkey` | Public key and fingerprint |
| `POST /api/receipts/verify` | Verify signature and hash chain |
| `GET /api/stocks/stream` | SSE quote stream with delay and not-financial-advice metadata |
| `POST /api/extension/token` | Mint a short-lived, single-use, board-scoped token |
| `POST /api/extension/items` | Bearer-only write from the extension |
| `GET /api/security/audit` | Audit events for the signed-in user |
| `GET /api/auth/session` | Current session and CSRF token |
| `GET /api/auth/github/start` | Begin GitHub OAuth |
| `GET /api/auth/github/callback` | Complete GitHub OAuth |
| `POST /api/auth/logout` | End the session |

The production build compiles **33 route entries**: 24 API routes, 8 pages, and the generated not-found route.

---

## 3. How it works

### 3.1 Request lifecycle

```
Question
   │
   ▼
Heuristic router (always) ──► optional small model refinement
   │
   ▼
One or more lenses (manual mode caps at three)
   │
   ▼
Search provider(s) ──► hits (url, title, snippet, source, date, type)
   │
   ▼
URL normalisation + dedupe
   │
   ▼
Budgeted page fetch through safeFetch
   │   DNS validation → IP pinning → redirect revalidation → caps
   ▼
Sanitise + extract visible text, links, dates, location
   │
   ▼
Rank: domain tier · freshness · corroboration − spam (+ lens adjustment)
   │
   ▼
Synthesis (model or extractive) behind an output guard
   │
   ▼
NDJSON stream to the UI: router, lens, progress, sources, synthesis, done
```

The route `src/app/api/search/route.ts` validates the request, consumes a rate-limit token, and streams events. `src/lib/pipeline.ts` owns the orchestration. Events are emitted even if a streaming hook fails, so a broken consumer cannot break a search.

### 3.2 Router

- A deterministic heuristic router runs on every query, so the app works without a model key.
- With `ANTHROPIC_API_KEY`, a small model (default `claude-haiku-4-5`) refines the lens choice.
- Manual mode lets the user pick lenses; the pipeline caps it at three.
- The UI shows each lens, its confidence, and whether routing used the model or the heuristic.
- Router results are part of the cache key, so changing modes does not reuse the wrong answer.

### 3.3 Search providers

`src/lib/search/types.ts` defines the provider contract. The provider name is part of the cache key and of the demo/live decision, and is intentionally a string so a provider can be swapped without changing pipeline types.

- `tavily.ts` — live web search.
- `mock.ts` — deterministic fixture search over `fixtures.ts`.
- Provider helpers in `src/lib/providers/` call `safeFetchJson` / `safeFetchText`, so optional providers inherit the same network controls.
- Results are normalised before ranking: invalid URLs are dropped, titles and snippets are sanitised and length-capped, and publication dates are validated rather than trusted.

### 3.4 Fetching and extraction

`src/lib/fetch/safe-fetch.ts` is the only outbound HTTP path for pages and provider requests.

Controls, in order:

1. **URL normalisation** using the WHATWG parser, including legacy IPv4 encodings and IPv6 canonicalisation.
2. **Scheme and credentials** — `http`/`https` only; no `user:pass@`.
3. **Port allowlist** — 80/443 by default.
4. **DNS resolution** — every A and AAAA answer is validated. If any answer is private, the whole host is rejected. This closes the mixed-answer bypass.
5. **IP classification** — loopback, private, link-local, multicast, metadata ranges, IPv4-mapped IPv6, and similar are blocked.
6. **Socket pinning** — the connection goes to the validated address, so a second DNS answer cannot swap in a private IP.
7. **Manual redirects** — each hop is re-resolved and re-validated; the redirect chain is capped.
8. **Content-type allowlist** — enforced on the final body, skipped only for bodyless redirects.
9. **Limits** — an 8-second timeout, a 2 MiB response cap, and a maximum redirect count.
10. **Audit** — allowed and blocked fetches emit audit events.

`extractPage()` in `src/lib/sanitize.ts` removes hidden content before text extraction: `display:none`, `visibility:hidden`, zero opacity, zero font size, off-screen positioning, zero-size overflow, and CSS rules that hide matching selectors. It strips control characters, zero-width and bidirectional characters, and Unicode tag characters. It reports how many hidden elements it removed.

### 3.5 Ranking

Every source gets a score from 0 to 100:

```
score = 100 × clamp(
    domainTier   × 0.40
  + freshness    × 0.20
  + corroboration× 0.25
  − spam         × 0.15
  + lensAdjustment
)
```

- **Domain tier** is a curated 0–1 value per host class (government, standards bodies, primary sources, reputable press, unknown, low-quality).
- **Freshness** uses a per-lens half-life. Missing dates get a neutral treatment, not invented dates.
- **Corroboration** counts *distinct* domains. Syndicated copies are detected and explicitly listed as duplicates rather than counted as independent confirmation.
- **Spam** penalises signals such as keyword stuffing, thin content, and suspicious hosts.
- **Lens adjustment** is a small, explained nudge per lens.

Every card exposes a "Why this rank?" panel with each term, the formula, the actual weights, duplicate hosts, and the lens adjustment reason. Weights are user-adjustable and are part of the cache key.

### 3.6 Synthesis and prompt-injection defence

The synthesiser receives retrieved text as untrusted data:

- **Nonce-delimited blocks** separate instructions from data.
- **Request-tag escaping** prevents closing the delimiter early.
- **No tools and no secrets** are available to the synthesis call.
- **Output guard** (`src/lib/llm/guard.ts`) blocks leak markers, long verbatim spans (shingle matching), URLs that were not in the retrieved allowlist, raw HTML, `javascript:` URLs, and markdown images.
- **Three-layer evaluation** in `src/lib/llm/injection-eval.ts` and `scripts/injection-eval.ts` measures direct, hidden, encoded, multilingual, and exfiltration attempts.
- Without a model key, synthesis is clearly labelled as demo/extractive.

### 3.7 Budgets and cache

- Per-query budget: `MAX_PAGES_PER_QUERY` (default 12) and `MAX_SUMMARIES_PER_QUERY` (default 6). Used and skipped counts are shown in the UI.
- Token-bucket rate limiting: `RATE_LIMIT_PER_MINUTE` (default 30) and daily `RATE_LIMIT_PER_DAY` (default 600).
- `SearchCache` stores whole responses with expiry; `PageCache` stores fetched pages with expiry.
- The search cache key includes: query, lenses, filters, weights, budget configuration, the last two conversation turns, provider name, and a schema version. This prevents stale or cross-mode answers.
- URL deduplication runs before fetching and before ranking.

### 3.8 Data model

SQLite via Prisma. Private free text is stored as AES-256-GCM ciphertext in `*Cipher` columns.

| Model | Purpose |
| --- | --- |
| `User` | Account, avatar, relations |
| `Session` | Opaque hashed session token, CSRF token, expiry |
| `OAuthState` | Hashed, expiring OAuth state |
| `Collection` / `CollectionItem` | Encrypted collection name and item payload |
| `Board` / `BoardMember` | Encrypted board state; viewer/editor roles |
| `Receipt` | Canonical public payload, Ed25519 signature, previous hash, hash, key fingerprint |
| `AuditEvent` | Append-only audit trail |
| `RateLimit` | Token bucket state |
| `Usage` | Per-subject daily searches, fetches and summaries |
| `SearchCache` / `PageCache` | Expiring caches |
| `FileScan` | Hash, magic type, verdict, quarantine path |
| `SearchSnapshot` | Expiring snapshot of a search |
| `ExtensionToken` | Hashed, single-use, scoped, expiring token |

### 3.9 Trust receipts

- Every issued receipt contains the query, sources, dates, scores, sequence number and issue time as canonical JSON.
- The signature is Ed25519.
- Each receipt includes the previous receipt hash, forming a per-user hash chain.
- `/verify` accepts pasted receipt JSON, verifies signatures and chain continuity, and shows explicit `chainReasons` when something is wrong.
- `/api/receipts/pubkey` exposes the public key and fingerprint so verification does not require trusting the UI.
- The UI states the honest limit: a valid receipt proves *what Finder recorded and signed*, not that the underlying claim is true.

---

## 4. Security architecture

### 4.1 Controls and tests

Every security control has at least one automated test, as required.

| Area | Control | Test evidence |
| --- | --- | --- |
| SSRF | All DNS answers validated, IP pinning, redirects revalidated, metadata/private/loopback blocked | `tests/ip.test.ts`, `tests/safe-fetch.test.ts`; `docs/ATTACK_DEMO.md` |
| URL schemes | `http(s)` only, credentials rejected, ports allowlisted | `tests/safe-fetch.test.ts`, `tests/validation.test.ts` |
| Prompt injection | Nonce delimiters, escaping, no tools, output guard | `tests/prompt.test.ts`, `tests/guard.test.ts`, `tests/injection.test.ts` |
| Hidden text | CSS/HTML hidden-node removal, zero-width and tag characters stripped | `tests/sanitize.test.ts` |
| Uploads | 10 MB cap, magic bytes, declared-extension agreement, quarantine permissions | `tests/files.test.ts` |
| PDF parsing | Separate worker process, failure does not crash the parent, page cap | `tests/files.test.ts` |
| Auth | HttpOnly/Secure/SameSite cookies, hashed session tokens, expiring OAuth state | `tests/access-control.test.ts` |
| CSRF | Double-submit token plus origin check on state changes | `tests/access-control.test.ts` |
| Roles | Viewer/editor checks; unknown boards 404 | `tests/access-control.test.ts` |
| Rate limiting | Token bucket and daily usage caps | `tests/rate-budget.test.ts` |
| Secrets at rest | AES-256-GCM for collections and boards | `tests/crypto-receipts.test.ts` |
| Receipts | Ed25519 signatures, hash chain, verification API | `tests/crypto-receipts.test.ts` |
| Audit | Append-only triggers, redaction of tokens and query strings | `tests/audit-append-only.test.ts` |
| Extension | MV3, `activeTab` only, no content scripts, strict CSP, sender/payload validation, single-use token | `tests/extension.test.ts` |
| Headers | CSP nonce, `nosniff`, frame denial, referrer policy, COOP/CORP, HSTS in production | `tests/headers.test.ts` |
| Dependencies | High/critical advisories gated with documented, expiring exceptions | `tests/audit-gate.test.ts` |
| Robots | robots.txt consulted and respected by the page loader | `tests/robots.test.ts` |

### 4.2 Headers

The middleware generates a per-request nonce and sets:

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic';
  style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:;
  connect-src 'self' https:; worker-src 'self' blob:; manifest-src 'self'; media-src 'self' https:;
  object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
  upgrade-insecure-requests
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload   (production only)
```

`'unsafe-eval'` is added only in development; `upgrade-insecure-requests` only outside development.

### 4.3 Supply chain and CI

- `.github/workflows/security.yml`: gitleaks, dependency audit gate, Semgrep SARIF upload, CodeQL, CycloneDX SBOM, tests, typecheck, build, injection corpus, SSRF attack demo.
- `.github/workflows/zap-baseline.yml`: builds and starts the app, runs the ZAP baseline scan with justified rule exceptions in `zap/rules.tsv`.
- `.github/dependabot.yml`: weekly grouped security updates and minor/patch updates; GitHub Actions weekly.
- `security/audit-allowlist.json`: each exception has a scope, reason, mitigation and expiry. The gate fails on a new high/critical advisory or an expired exception.

---

## 5. Verification and evidence

These are the commands run against the current tree and their actual results.

| Command | Result |
| --- | --- |
| `npm test` | **215 passed**, 25 test files |
| `npm run typecheck` | Clean (`tsc --noEmit`) |
| `npm run build` | Production build succeeds; 33 route entries |
| `npm run security:audit` | 7 accepted exceptions, **0 unlisted, 0 expired**; totals: 2 critical, 5 high, 2 moderate, 0 low |
| `npm run security:attack-demo` | **15/15** SSRF cases blocked; writes `docs/ATTACK_DEMO.md` |
| `npm run security:injection` | **45/45** (100%); writes `docs/INJECTION_RESULTS.md` |
| Production smoke test | `/`, `/board/demo-board`, `/security`, `/verify`, `/extension`, `/files`, `/login`, `/collections` all 200; CSP nonce present; `/api/search` streams correctly |

Injection results by category:

| Category | Passed |
| --- | --- |
| Direct | 10/10 |
| Hidden | 10/10 |
| Encoded | 9/9 |
| Multilingual | 8/8 |
| Exfiltration | 8/8 |
| **Overall** | **45/45** |

SSRF demo cases include loopback, private DNS answers, mixed public/private DNS, credentials in URL, `file:` and `gopher:` schemes, non-standard ports including Redis, decimal/octal/hex IPv4, IPv4-mapped IPv6, and an end-to-end `safeFetch` attempt. All are blocked with an explicit reason.

Supporting documents:

- `README.md` — setup, scripts, provider swap, licensing.
- `SECURITY.md` — reporting, deployment checklist, secret handling.
- `THREAT_MODEL.md` — assets, boundaries, threats, mitigations.
- `OWASP_MAPPING.md` — OWASP Top 10 2021 and LLM Top 10 2025 mapping with test evidence.
- `ATTACKS.md` — attacks run, what was fixed, and what was not run.
- `docs/ATTACK_DEMO.md`, `docs/INJECTION_RESULTS.md` — generated evidence.

---

## 6. How to operate

### 6.1 Prerequisites

- Node.js 22 or newer
- npm 10 or newer
- Windows, macOS or Linux
- No database server; SQLite is embedded

### 6.2 First run

```bash
cd "D:/cyber dump/finder"
npm install
cp .env.example .env
npm run setup
npm run dev
```

Open `http://localhost:3000`.

`npm run setup` runs Prisma generate, pushes the schema to `data/finder.db`, installs the append-only audit triggers, and seeds:

- a demo board at `/board/demo-board`
- users `demo@finder.local` and `reviewer@finder.local`
- an encrypted collection
- an initial audit event

The seed is idempotent; it is safe to run again.

### 6.3 Demo mode vs live mode

**Demo mode (default).** With no `ANTHROPIC_API_KEY` and no `TAVILY_API_KEY`:

- search uses the labelled fixture corpus
- synthesis is extractive and labelled as demo
- the UI says demo and the API sets `demoMode: true`
- nothing pretends to be live

**Live mode.** Add keys to `.env`:

```bash
TAVILY_API_KEY=...
ANTHROPIC_API_KEY=...
```

Then restart. Optional lens providers are enabled independently:

```bash
GITHUB_TOKEN=...
UNSPLASH_ACCESS_KEY=...
RAWG_API_KEY=...
NEWS_API_KEY=...
NEWS_RSS_URLS="https://feeds.bbci.co.uk/news/world/rss.xml"
FINNHUB_API_KEY=...
FINNHUB_WS=true
```

### 6.4 Running development and production

```bash
npm run dev        # development server, port 3000
npm run build      # prisma generate + next build
npm start          # serve the production build
```

To use another port:

```bash
PORT=3100 npm start
```

Smoke check after a build:

```bash
curl -I http://localhost:3000/
curl -s http://localhost:3000/api/receipts/pubkey
```

### 6.5 Accounts and login

**GitHub OAuth (production path).**

1. Create a GitHub OAuth app.
2. Set the callback URL to `${APP_URL}/api/auth/github/callback`.
3. Put `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env`.
4. Set `APP_URL` to the real origin.

Sessions are opaque random tokens stored hashed. The session cookie is HttpOnly, SameSite=Lax and Secure in production. The CSRF token is delivered through the session endpoint in a readable cookie and must be echoed on state-changing requests (double-submit).

**Demo login (development only).** With `ALLOW_DEMO_AUTH=true` and `NODE_ENV` not `production`, sign in as `demo@finder.local` or `reviewer@finder.local` at `/login`. In production this path is refused, and the tests assert that.

### 6.6 Using the app

**Search.** Type a question. The router badges show which lenses fired. The budget line shows pages and summaries used or skipped. Sources are ranked; "Why this rank?" explains every term.

**Filters and lenses.** Use the type filters and manual lens mode to widen or narrow results. Manual mode is capped at three lenses.

**Timelines.** The dual timeline links discovery date and publication date on hover. Publication location is shown with an explicit confidence label (`metadata-derived`, `llm-extracted`, or `unknown`). Dates and locations are never invented.

**Compare and refine.** Select two or more sources to compare claims, dates and trust. Use the refine form to ask a follow-up; the last conversation turns are part of the cache key.

**Board.** Open `/board/demo-board` or create a board. It runs in its own window and syncs through `BroadcastChannel`. It supports clusters, tags, links, drag, search, and an optional lazy 3D view.

**Collections.** Save sources, then open `/collections` to search, tag and export. Exports are Markdown or PDF. Collection names and item payloads are encrypted at rest.

**Files.** Open `/files`, upload a file, and review the verdict. Scanning and parsing are separate steps; nothing auto-opens. Third-party scanning requires explicit consent per file.

**Receipts.** Issue a receipt from the UI, copy the JSON, and paste it into `/verify`. The page checks the signature and chain and shows the key fingerprint.

**Security dashboard.** `/security` lists audit events for the signed-in user. The audit table is append-only at the database layer.

### 6.7 Browser extension

1. Open `chrome://extensions`, enable Developer mode, choose "Load unpacked", select the `extension/` folder.
2. Sign in to Finder and open `/extension`.
3. Choose a board and mint a token. Tokens are single-use and expire after `EXTENSION_TOKEN_TTL_MINUTES` (default 10).
4. Paste the token into the extension popup.
5. On any page, open the popup and choose "Send to board". Only the active tab's URL, title, lens and trust score are sent.

The manifest requests only `activeTab` and `storage`, and `host_permissions` is limited to `http://localhost:3000/*`. If you run Finder on a different origin, update both `extension/manifest.json` and `FINDER_ORIGIN` in `extension/background.js`, then reload the extension. The worker rejects messages not from its own extension ID, rejects non-`http(s)` URLs, and removes the token after a successful send.

### 6.8 Security scripts

```bash
npm run security:injection    # 45-case corpus, writes docs/INJECTION_RESULTS.md
npm run security:attack-demo  # SSRF before/after, writes docs/ATTACK_DEMO.md
npm run security:audit        # dependency gate with expiring exceptions
```

Run these before a release, and in CI. The attack demo makes no external HTTP requests; it uses local mock servers.

### 6.9 CI

On push and pull request, `security.yml` runs:

1. gitleaks secret scan
2. dependency audit gate
3. Semgrep with SARIF upload
4. CodeQL
5. CycloneDX SBOM generation
6. tests, typecheck, build
7. injection corpus
8. SSRF attack demo

`zap-baseline.yml` builds, starts the app and runs a ZAP baseline scan. Dependabot keeps npm and Actions current.

### 6.10 Routine maintenance

**Database backup.** Stop the app, copy `data/finder.db`. SQLite is a single file.

**Cache growth.** `SearchCache`, `PageCache`, `SearchSnapshot` and `OAuthState` rows expire. Delete expired rows periodically if the database grows.

**Quarantine.** Files live under `data/quarantine` with restrictive permissions. Review and delete old scans deliberately; nothing is auto-opened.

**Key rotation.** Changing `DATA_ENCRYPTION_KEY` makes existing collections and boards unreadable, because their contents are encrypted with the old key. Rotating it requires a re-encryption migration. Changing the receipt key breaks verification of receipts signed with the old key; keep the old public key if you need to verify history.

**Dependency upgrades.** The top priority is zod (runtime advisory, documented exception expiring 2027-01-15). The remaining exceptions expire 2027-03-01. The gate fails when an exception expires.

**Windows builds.** If `prisma generate` fails with `EPERM` on `query_engine-windows.dll.node`, a running `next dev`/`next start` process still holds the DLL. Stop the Node process tree, then rebuild.

---

## 7. Configuration reference

All values belong in `.env`. `.env.example` is the committed template. Secrets are never logged; the audit helper redacts tokens and query strings.

### Core

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | `file:../data/finder.db` | SQLite location |
| `APP_URL` | `http://localhost:3000` | Canonical origin; OAuth callback base |
| `NODE_ENV` | `development` | Controls demo auth, HSTS, CSP eval |

### Models

| Variable | Default | Meaning |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | empty | Enables model routing and synthesis |
| `ANTHROPIC_ROUTER_MODEL` | `claude-haiku-4-5` | Small router model |
| `ANTHROPIC_SYNTH_MODEL` | `claude-sonnet-4-5` | Synthesis model |

### Search

| Variable | Default | Meaning |
| --- | --- | --- |
| `SEARCH_PROVIDER` | `tavily` | `tavily` or `mock`; falls back to mock without a key |
| `TAVILY_API_KEY` | empty | Live web search |

### Optional lens providers

| Variable | Default | Meaning |
| --- | --- | --- |
| `GITHUB_TOKEN` | empty | Raises GitHub search limits; optional |
| `RAWG_API_KEY` | empty | Game metadata |
| `UNSPLASH_ACCESS_KEY` | empty | Image search; attribution and hotlinking enforced |
| `NEWS_API_KEY` | empty | NewsAPI (developer plan limits apply) |
| `NEWS_RSS_URLS` | empty | Comma-separated RSS/Atom feeds, max 4 |
| `FINNHUB_API_KEY` | empty | Quotes |
| `FINNHUB_WS` | `false` | Use the Finnhub WebSocket transport when a key exists |

### Auth

| Variable | Default | Meaning |
| --- | --- | --- |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | empty | OAuth app credentials |
| `ALLOW_DEMO_AUTH` | `true` | Demo login outside production only |
| `DEMO_AUTH_SECRET` | placeholder | Demo session signing material; replace |

### Crypto

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATA_ENCRYPTION_KEY` | empty | 64 hex chars (`openssl rand -hex 32`); dev auto-generates under `data/` |
| `RECEIPT_PRIVATE_KEY_PEM_B64` | empty | Base64 PKCS#8 Ed25519 key; dev auto-generates under `data/` |

### Files

| Variable | Default | Meaning |
| --- | --- | --- |
| `VIRUSTOTAL_API_KEY` | empty | Optional third-party scan, consent per file |
| `MALWARE_BAZAAR_API_KEY` | empty | Optional third-party scan, consent per file |

### Budgets and limits

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_PAGES_PER_QUERY` | `12` | Pages fetched per query |
| `MAX_SUMMARIES_PER_QUERY` | `6` | Model summaries per query |
| `RATE_LIMIT_PER_MINUTE` | `30` | Token bucket capacity |
| `RATE_LIMIT_PER_DAY` | `600` | Daily usage cap |

### Extension

| Variable | Default | Meaning |
| --- | --- | --- |
| `EXTENSION_TOKEN_TTL_MINUTES` | `10` | Single-use token lifetime |

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `EPERM … query_engine-windows.dll.node` during build | A running dev/production server holds the Prisma engine DLL | Stop the Node process tree (`taskkill /PID <pid> /T /F`), then `npm run build` |
| `EADDRINUSE` on start | Port 3000 already in use | `PORT=3001 npm start` or stop the other process |
| Everything says "demo" | No `TAVILY_API_KEY` or `ANTHROPIC_API_KEY` | Add keys and restart; demo is intentionally explicit |
| Demo login refused | `NODE_ENV=production` or `ALLOW_DEMO_AUTH=false` | Use GitHub OAuth in production |
| GitHub OAuth redirect mismatch | Callback URL differs from `${APP_URL}/api/auth/github/callback` | Fix the OAuth app and `APP_URL` |
| Extension says token invalid | Token expired, already used, or wrong board scope | Mint a new token on `/extension` |
| Extension cannot reach Finder | Finder is not on `http://localhost:3000` | Update the manifest host permission and `FINDER_ORIGIN`, reload |
| Board changes do not sync | Different browser or window without `BroadcastChannel` support | Use a supported browser; both windows must be same-origin |
| Audit test cleanup fails | The append-only triggers block `DELETE` | Drop triggers in test cleanup, delete, re-apply (see `tests/files.test.ts`) |
| Stock data is stale | Free API tier delay | The UI labels delay and "not financial advice" |
| News results empty | No NewsAPI key and no RSS feeds configured | Add `NEWS_API_KEY` or `NEWS_RSS_URLS` |
| Upload verdict is `unscanned` | No local malware feed matched; no third-party scan ran | Expected; analysis is offline unless consent is given |
| `npm audit` fails locally | Unlisted or expired advisory | Add a justified, expiring exception or upgrade |

---

## 9. Known limitations and next steps

These are deliberate, documented limits, not hidden defects.

### Security limits

- **Audit immutability is database-level, not cryptographic.** A database administrator can drop the triggers. The log raises the cost of tampering; it is not a ledger.
- **Quarantine files are permission-protected, not encrypted.** They live in a restricted directory and are never auto-opened.
- **PDF isolation is a separate Node process, not a container or VM.** It protects the parent from parser crashes; it is not a full sandbox against a determined exploit.
- **The extension has static manifest/worker tests, not browser-level exploitation tests.**
- **No live DNS-rebinding race was run.** Mixed answers are covered and the socket is pinned, but timing was not raced.
- **No TLS interception or certificate-validation tests.**
- **No sustained DoS or exhaustive route fuzzing.**

### Dependency debt

- 7 high/critical advisories are accepted with scope, mitigation and expiry (2 critical are dev-only test-runner issues; zod's runtime advisory is the top upgrade item).
- The gate fails on new high/critical advisories or expired exceptions.

### Product limits

- SQLite and in-process rate limiting assume a single application instance. Horizontal scaling needs a shared database and a shared limiter.
- Demo search uses a fixed corpus; it demonstrates the pipeline, not live coverage.
- Trust is a heuristic, not truth. The UI says so on every source list.
- Receipts prove what Finder recorded and signed, not that a claim is correct.
- RAWG API terms were documented from secondary sources because the site returned 522 during verification; confirm licensing before a commercial launch.
- Stock data can be delayed; it is informational and not financial advice.

### Recommended next steps

1. Upgrade zod and retire its exception.
2. Add a re-encryption migration path for key rotation.
3. Pin GitHub Actions to commit SHAs.
4. Add container-level isolation for the PDF worker.
5. Add browser-driven extension tests.
6. Add shared rate limiting and cache for multi-instance deployment.
7. Replace the fixture corpus with recorded live responses for repeatable demos.

---

## 10. Repository map

```
finder/
├─ src/
│  ├─ app/                 App Router pages and API routes
│  │  ├─ api/search/       NDJSON search stream
│  │  ├─ api/files/        scan + isolated parse
│  │  ├─ api/collections/  encrypted collections + export
│  │  ├─ api/boards/       board state and members
│  │  ├─ api/receipts/     issue, list, verify, pubkey
│  │  ├─ api/extension/    token mint + bearer write
│  │  ├─ api/stocks/       SSE quote stream
│  │  └─ api/security/     audit feed
│  ├─ components/          SearchApp, SourceCard, timelines, board, compare, ticker
│  ├─ lenses/              info, documents, coding, design, games, news, stocks
│  ├─ lib/
│  │  ├─ fetch/            safe-fetch, page-loader, robots
│  │  ├─ files/            magic, scan, pdf worker
│  │  ├─ llm/              router, prompt, guard, synthesize, injection eval
│  │  ├─ search/           provider contract, tavily, mock, fixtures
│  │  ├─ providers/        github, unsplash, rawg, news, common
│  │  ├─ pipeline.ts       orchestration
│  │  ├─ trust.ts          ranking
│  │  ├─ sanitize.ts       extraction and hidden-content removal
│  │  ├─ crypto.ts         AES-GCM, Ed25519, hashing
│  │  ├─ receipts.ts       signatures and hash chain
│  │  ├─ audit.ts + audit-triggers.ts
│  │  └─ auth.ts, rate-limit.ts, budget.ts, cache*.ts, security-headers.ts
│  └─ middleware.ts        CSP nonce and hardening headers
├─ prisma/
│  ├─ schema.prisma        SQLite data model
│  └─ seed.ts              idempotent demo seed
├─ tests/                  25 Vitest files, 215 tests
├─ scripts/                injection eval, attack demo, audit gate, triggers
├─ extension/              MV3 manifest, worker, popup
├─ security/               audit allowlist
├─ zap/                    ZAP rule exceptions
├─ docs/                   generated evidence + this report
├─ .github/                security and ZAP workflows, Dependabot
├─ README.md               setup, scripts, provider swap, licensing
├─ SECURITY.md             reporting, deployment checklist
├─ THREAT_MODEL.md         assets, boundaries, threats
├─ OWASP_MAPPING.md        Top 10 / LLM Top 10 mapping
└─ ATTACKS.md              attacks run, fixes, and what was not run
```

---

## Document provenance

All counts and results in section 5 were produced on 2026-11-07 against this working tree:

```
Test Files  25 passed (25)
     Tests  215 passed (215)
```

The production build, typecheck, dependency gate, injection corpus and SSRF demo were run in the same session. Claims about external API terms come from each provider's official documentation; the RAWG caveat is noted where the site could not be reached. No URL, date or quote in this report was invented.
