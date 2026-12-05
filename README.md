# Finder

A security-first universal research assistant. Ask a question in plain language; Finder routes it across lenses, retrieves real pages, ranks them with a transparent trust score, and shows you the receipts — every claim links to a retrieved source.

This repository is a working Next.js application, not a mockup. It ships with 215 automated tests, a prompt-injection corpus, an SSRF attack demo, signed trust receipts, an append-only audit log, and a Manifest V3 extension.

---

## Quick start

Requirements: Node 22+, npm 10+.

```bash
npm install
cp .env.example .env       # then edit the values you need
npm run setup              # prisma generate + db push + audit triggers + seed
npm run dev                # http://localhost:3000
```

`npm run setup` creates `data/finder.db`, an encrypted demo board at `/board/demo-board`, and the users `demo@finder.local` / `reviewer@finder.local`. With `ALLOW_DEMO_AUTH=true` and a non-production `NODE_ENV`, you can sign in with either email at `/login`.

**Demo mode is explicit.** With no `ANTHROPIC_API_KEY` or `TAVILY_API_KEY`, Finder uses a labelled fixture corpus and extractive summaries. The UI says "demo" and the API sets `demoMode: true`; nothing pretends to be live.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm test` | Vitest suite (security, pipeline, DB, PDF worker, extension, providers) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | Prisma generate + production build |
| `npm run security:injection` | Runs the 45-case prompt-injection corpus, writes `docs/INJECTION_RESULTS.md` |
| `npm run security:attack-demo` | Before/after SSRF demo, writes `docs/ATTACK_DEMO.md` |
| `npm run security:audit` | Dependency audit with documented, expiring exceptions |
| `npm run db:seed` | Re-seed demo data (idempotent) |

---

## What it does

- **Multi-label router.** A heuristic router runs always; with `ANTHROPIC_API_KEY` a small model refines lens choice. Manual mode activates up to three lenses.
- **Seven lenses.** Info, Documents, Coding, Design, Games, News, Stocks. Each lens exposes `sources()`, `rank()`, a card id and a router description in `src/lenses/<id>/index.ts`.
- **Transparent ranking.** `100 × clamp(tier·0.40 + freshness·0.20 + corroboration·0.25 − spam·0.15 + lens adjustment)`. Every card has "Why this rank?" with each term, the formula, and the weights actually used.
- **Dual timelines.** Discovery vs publication date, hover-linked; publication location is shown with `metadata-derived` / `llm-extracted` / `unknown` confidence. Dates and locations are never invented.
- **Board.** `/board/[id]` opens in a separate window, syncs through `BroadcastChannel`, supports clusters, tags, links, drag, search and an optional lazy 3D view.
- **Compare and refine.** Select sources to compare claims, dates and trust; refine a search conversationally.
- **Collections.** Encrypted at rest (AES-256-GCM), searchable, exportable as Markdown or PDF.
- **Trust receipts.** Ed25519-signed export of the query, sources, dates and scores with a per-user hash chain, verifiable at `/verify`.
- **Security dashboard.** `/security` shows the append-only audit trail; `/files` handles quarantined uploads; `/extension` pairs the browser extension.

### API surface

All routes are server-side. Every mutating route validates with zod, checks CSRF and origin, and applies rate limits.

| Route | Purpose |
| --- | --- |
| `POST /api/search` | NDJSON event stream: router → lens → progress → sources → synthesis → done |
| `POST /api/files/scan` | Magic-byte check, hash reputation, quarantine; never auto-opens |
| `POST /api/files/[id]/parse` | PDF text extraction in an isolated worker process |
| `POST /api/collections`, `/items` | Encrypted collections |
| `GET /api/collections/[id]/export?format=pdf` | Markdown or PDF export |
| `GET/POST /api/boards`, `/members` | Board state and viewer/editor sharing |
| `POST /api/receipts`, `POST /api/receipts/verify` | Issue and verify signed receipts |
| `GET /api/stocks/stream` | SSE quote stream (delay label + not-financial-advice in every event) |
| `POST /api/extension/token`, `/items` | Single-use, board-scoped MV3 token; Bearer-only write |
| `GET /api/security/audit` | Audit log for the signed-in user |

---

## Configuration

Copy `.env.example` to `.env`. Secrets never belong in `NEXT_PUBLIC_*` variables and are never logged; the audit helper redacts token-like strings and URL query strings before persisting.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLite path, default `file:../data/finder.db` |
| `APP_URL` | Origin used for OAuth redirects and CSRF origin checks |
| `ANTHROPIC_API_KEY` | Enables model routing and synthesis; absent → demo mode |
| `ANTHROPIC_ROUTER_MODEL`, `ANTHROPIC_SYNTH_MODEL` | Model ids |
| `SEARCH_PROVIDER`, `TAVILY_API_KEY` | Search provider; missing key → mock |
| `GITHUB_TOKEN` | Raises GitHub search limits (10 → 30 req/min) |
| `UNSPLASH_ACCESS_KEY`, `RAWG_API_KEY`, `NEWS_API_KEY` | Optional lens providers |
| `NEWS_RSS_URLS` | Comma-separated RSS/Atom fallback feeds (max 4) |
| `FINNHUB_API_KEY`, `FINNHUB_WS` | Quotes; `FINNHUB_WS=true` enables the WebSocket adapter |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth; required in production |
| `ALLOW_DEMO_AUTH` | Development sign-in; ignored in production |
| `DATA_ENCRYPTION_KEY` | 32-byte hex AES key; required in production |
| `RECEIPT_PRIVATE_KEY_PEM_B64` | Ed25519 private key (PKCS#8, base64); dev key generated otherwise |
| `MAX_PAGES_PER_QUERY`, `MAX_SUMMARIES_PER_QUERY` | Per-query budget |
| `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_PER_DAY` | Per-IP/user limits |
| `EXTENSION_TOKEN_TTL_MINUTES` | Extension token lifetime (1–60) |

Generate keys:

```bash
openssl rand -hex 32                       # DATA_ENCRYPTION_KEY
openssl genpkey -algorithm ed25519 -out receipt.pem
openssl pkcs8 -topk8 -nocrypt -in receipt.pem -outform DER | base64 -w0
```

---

## Swapping the search provider

Implement `SearchProvider` (`src/lib/search/types.ts`) and return normalised `SearchHit`s. Then change `src/lib/search/provider.ts` (or inject it in tests). Nothing downstream knows which provider ran; the provider id is part of the cache key.

```ts
import type { SearchProvider, SearchOptions } from "@/lib/search/types";

export class MyProvider implements SearchProvider {
  name = "my-provider";
  live = true;

  async search(query: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
    const res = await fetch("https://api.example.com/search", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.MY_KEY}` },
      body: JSON.stringify({ q: query, n: opts.limit ?? 10 }),
    });
    const data = await res.json();
    return data.results.map((r: any) => ({
      url: r.url,                 // must be the real result URL
      title: r.title,
      snippet: r.snippet,         // your paraphrase or provider snippet
      publishedAt: r.published ?? null,
      mime: r.mime ?? null,
    }));
  }
}
```

Rules for any provider: return only URLs you actually received, keep snippets short, and never fill a missing date with a guess. Outbound page fetches still go through `safeFetch`; a provider response is untrusted input.

---

## Lens integrations and API terms

Each optional provider is disabled unless its key is present, and a provider failure degrades to web search rather than failing the lens.

| Lens | Integration | Terms / licensing notes |
| --- | --- | --- |
| Coding | GitHub REST repository search (`/search/repositories`) | [GitHub REST docs](https://docs.github.com/en/rest/search/search): 10 search req/min unauthenticated, 30 authenticated. Repository content keeps its own licence; always link to the repo, do not re-host code. |
| Design | Unsplash photo search + server-side palette extraction | [Unsplash API guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines): attribute the photographer and Unsplash, hotlink `images.unsplash.com` URLs (Finder does not re-host), use UTM referral links. Respect the demo rate limit. |
| Games | RAWG games API | [RAWG API terms](https://rawg.io/tos_api) (page was intermittently unavailable when this was written): free tier is for personal use with attribution and an active link to RAWG; commercial/high-volume use needs the Business plan. Verify current terms before launch. |
| News | NewsAPI.org + optional RSS/Atom feeds | [NewsAPI pricing](https://newsapi.org/pricing): free Developer plan is development/testing only, 100 req/day, 24-hour delay, no uptime SLA. Do not ship it as a production news source without a paid plan. RSS items link to the publisher; feed content keeps the publisher's copyright. |
| Stocks | Finnhub REST quotes + optional WebSocket trades | [Finnhub terms](https://finnhub.io/terms-of-service): market data may not be redistributed without approval and must be deleted when the subscription ends. Finder labels quotes as delayed and never gives advice; do not expose a public redistribution endpoint. |
| Search | Tavily (default) | Results inherit the underlying pages' terms. Keep the provider attribution and check your Tavily plan for commercial use. |

Every card links to the source page. Finder does not scrape behind logins, respects `robots.txt` for page fetches (`src/lib/fetch/robots.ts`), and stores only what it needs.

---

## Security design

The full model is in [THREAT_MODEL.md](./THREAT_MODEL.md); the disclosure process is in [SECURITY.md](./SECURITY.md); control-by-control mapping is in [OWASP_MAPPING.md](./OWASP_MAPPING.md). Attacks actually run against this build are in [ATTACKS.md](./ATTACKS.md).

Highlights:

- **One egress path.** `safeFetch` is the only outbound HTTP client: http(s) only, no credentials, default ports, every DNS answer validated, socket pinned to a validated IP, redirects re-validated and capped, timeout/size/content-type limits.
- **Prompt injection containment.** Retrieved text is nonce-delimited untrusted data; the model has no tools, secrets or fetches; the output guard checks for prompt leakage, unverified URLs, markdown-image exfiltration, raw HTML and `javascript:` links. A 45-case corpus reports per-category pass rates.
- **Uploads.** Magic bytes decide type, not the extension. Size cap, quarantine, hash lookup, no auto-open, PDF parsing in a separate process. Third-party scanners require an explicit per-file consent flag.
- **Auth.** GitHub OAuth or development-only demo sign-in. Opaque session tokens stored hashed, HttpOnly/Secure/SameSite=Lax cookies, CSRF double-submit + origin check, token-bucket rate limits and daily budgets.
- **Crypto.** AES-256-GCM for collections and board state; Ed25519 receipts with a per-user hash chain; production refuses to start without keys.
- **Audit.** Append-only SQLite triggers block UPDATE/DELETE on `AuditEvent`; details are redacted. The dashboard is per-user; admin can still drop triggers (documented limitation).
- **Headers.** Per-request CSP nonce with `strict-dynamic`, HSTS in production, nosniff, frame deny, Referrer-Policy, COOP/CORP, Permissions-Policy. Verified in `tests/headers.test.ts`.
- **CI.** CodeQL, Semgrep, gitleaks, npm audit gate with expiring exceptions, CycloneDX SBOM, Dependabot, and a ZAP baseline scan against a built app.

---

## Browser extension

`extension/` is an unpacked Manifest V3 extension:

1. `npm run dev` and sign in.
2. Open `/extension`, choose a board and mint a single-use token.
3. In Chrome/Edge → Extensions → Developer mode → Load unpacked → select `extension/`.
4. Open any page, click the Finder icon, paste the token, send.

Properties: `activeTab` + `storage` only, the host permission is limited to `http://localhost:3000/*` (edit both the manifest and `FINDER_ORIGIN` in `background.js` for a deployment), no content scripts, no remote code, CSP `script-src 'self'`, sender-id check, http(s)-only URLs, token in `chrome.storage.session` and deleted after a successful send. The server stores only the token hash, enforces one use, a short TTL, and `board:write` scope.

---

## Known limitations and next steps

- **Trust score has no lexical relevance term.** A highly trusted but tangential source can outrank a directly relevant one. The demo provider filters by relevance; live search needs a relevance signal added to the formula.
- **Injection evaluation uses a simulated compromised model**, not a live one. It measures containment, extraction and output-guard layers, not model obedience.
- **Receipts prove issuance and integrity, not truth.** A signed receipt says Finder retrieved these sources and scored them this way at this time; it does not make the sources correct.
- **Stocks transport is SSE.** The App Router has no WebSocket server; the Finnhub WS adapter feeds the SSE route. A dedicated WS edge service is the next step for lower latency.
- **Free API tiers are not production licences** (NewsAPI especially). See the table above.
- **Dependency advisories are accepted with expiry.** The audit gate lists scope, mitigation and review date; zod is the top runtime item to upgrade. See `security/audit-allowlist.json`.
- **Audit immutability is trigger-based**, not cryptographic. A database administrator can drop triggers.
- **Not implemented:** passkeys/WebAuthn (OAuth is the strong path), OCR, embedding/RAG search, multi-tenant Postgres, live model red-teaming in CI.

Next steps: add relevance to ranking with an explainable term, upgrade zod and the Prisma/Vitest majors, add a live-model injection harness, and move stock ticks to a dedicated WebSocket service.

---

## Project layout

```
src/app/            routes: search, files, collections, boards, receipts, verify, security, extension
src/components/     SearchApp, SourceCard, DualTimeline, ComparePanel, BoardWindow, Board3D, StockTicker
src/lenses/         one folder per lens: sources(), rank(), router description
src/lib/fetch/      safeFetch, page loader, robots.txt
src/lib/llm/        router, prompt construction, output guard, injection evaluator
src/lib/files/      magic bytes, quarantine/scan, isolated PDF worker
src/lib/            trust, crypto, receipts, auth, audit, rate limits, boards, stocks
prisma/             schema + idempotent seed
tests/              26 Vitest files covering security and behaviour
corpus/             45 prompt-injection attempts
scripts/            injection eval, attack demo, audit gate, audit triggers
extension/          MV3 "Send to board"
docs/               generated security reports
```

Licence: source code is provided for review and coursework use; third-party data and APIs keep their own terms listed above.
