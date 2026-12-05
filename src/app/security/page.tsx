"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, useSession } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";

interface Event {
  id: string;
  type: string;
  detail: string;
  ip: string | null;
  createdAt: string;
}

interface AuditData {
  total: number;
  byType: Array<{ type: string; count: number }>;
  events: Event[];
  note: string;
}

const CONTROLS = [
  ["SSRF-safe fetcher", "Every outbound fetch resolves DNS, rejects private/metadata ranges (IPv4/IPv6/mapped/legacy), pins the validated IP, and re-validates each redirect."],
  ["Prompt-injection guard", "Sources are delimited with a random nonce; the summarizer has no tools; hidden text is stripped; outputs are checked for prompt leaks, unexpected URLs and markdown image exfiltration."],
  ["File quarantine", "Magic-byte typing, extension agreement, size caps, hash reputation, 0600 quarantine. PDFs are parsed in a separate process with a heap cap and timeout, never auto-opened."],
  ["Auth & sessions", "OAuth state hashed in DB + cookie, opaque session tokens stored hashed, HttpOnly/SameSite cookies, CSRF double-submit with timing-safe compare and Origin check."],
  ["Rate limits & budgets", "Token buckets per IP/user plus daily usage counters; the search budget caps pages and summaries per query."],
  ["Encryption at rest", "Collection names/items and board state use AES-256-GCM with authenticated metadata. Keys come from env in production."],
  ["Receipts", "Ed25519 signatures over canonical JSON with a per-user previous-hash chain; /verify can check exports offline."],
  ["Headers & CSP", "Nonce-based CSP with strict-dynamic, nosniff, frame denial, referrer policy, COOP/CORP, Permissions-Policy; HSTS in production."],
];

export default function SecurityPage() {
  const session = useSession();
  const [data, setData] = useState<AuditData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<AuditData>(`/api/security/audit${filter ? `?type=${encodeURIComponent(filter)}` : ""}`);
      setData(result);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the audit trail.");
    }
  }, [filter]);

  useEffect(() => {
    if (session.user) void load();
  }, [session.user, load]);

  return (
    <div className="space-y-4">
      <div>
        <p className="label">Operations</p>
        <h1 className="font-serif text-2xl font-semibold">Security dashboard</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-mute">
          Controls, tests and the append-only audit trail. This page shows your events only; system-wide counts stay in logs.
        </p>
      </div>

      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {CONTROLS.slice(0, 4).map(([title, detail]) => (
          <div key={title} className="panel p-3">
            <h2 className="text-[12px] font-semibold text-paper">{title}</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-mute">{detail}</p>
          </div>
        ))}
      </section>

      {!session.user ? (
        <div className="panel p-6 text-center text-sm text-mute">
          <a href="/login" className="btn btn-primary mr-2 inline-flex">Sign in</a>
          to see your audit trail.
        </div>
      ) : (
        <section className="panel p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Audit trail</h2>
            {data && <span className="font-mono text-[10px] text-ink-500">{data.total} events</span>}
            <select className="input ml-auto w-48 text-[12px]" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="">All types</option>
              {(data?.byType ?? []).map((row) => (
                <option key={row.type} value={row.type}>
                  {row.type} ({row.count})
                </option>
              ))}
            </select>
            <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => void load()}>
              Refresh
            </button>
          </div>
          {error && <p className="mt-2 text-[12px] text-rose">{error}</p>}
          <div className="scroll-thin mt-2 max-h-[460px] overflow-y-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-ink-900 text-ink-500">
                <tr>
                  <th className="py-1 pr-2 font-medium">When</th>
                  <th className="py-1 pr-2 font-medium">Type</th>
                  <th className="py-1 pr-2 font-medium">Detail</th>
                  <th className="py-1 font-medium">IP</th>
                </tr>
              </thead>
              <tbody>
                {(data?.events ?? []).map((event) => (
                  <tr key={event.id} className="border-t border-ink-800/70 align-top">
                    <td className="whitespace-nowrap py-1.5 pr-2 text-ink-500">{formatDateTime(event.createdAt)}</td>
                    <td className="whitespace-nowrap py-1.5 pr-2 font-mono text-acid/80">{event.type}</td>
                    <td className="py-1.5 pr-2 text-mute">{event.detail}</td>
                    <td className="whitespace-nowrap py-1.5 font-mono text-ink-500">{event.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data?.events.length === 0 && <p className="py-4 text-[12px] text-ink-500">No events for this filter yet.</p>}
          </div>
          <p className="mt-2 border-t border-ink-800 pt-2 text-[10px] leading-relaxed text-ink-500">{data?.note ?? "Audit rows are append-only via SQLite triggers."}</p>
        </section>
      )}

      <section className="grid gap-3 md:grid-cols-2">
        {CONTROLS.slice(4).map(([title, detail]) => (
          <div key={title} className="panel p-3">
            <h2 className="text-[12px] font-semibold text-paper">{title}</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-mute">{detail}</p>
          </div>
        ))}
      </section>

      <p className="text-[11px] text-ink-500">
        Every control above has at least one automated test under <code className="font-mono">tests/</code>. Known limitations are listed in{" "}
        <code className="font-mono">THREAT_MODEL.md</code>; disclosure policy is in <code className="font-mono">SECURITY.md</code>.
      </p>
    </div>
  );
}
