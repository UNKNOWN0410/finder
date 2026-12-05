"use client";

import { useEffect, useState } from "react";
import { apiFetch, useSession } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";

interface VerifyResponse {
  valid: boolean;
  chainReasons: string[];
  receipts: Array<{ seq: number; hash: string; valid: boolean; reasons: string[]; query: string | null; issuedAt: string | null; sources: number | null }>;
  keyFingerprint: string;
  disclaimer: string;
}

interface ReceiptMeta {
  id: string;
  seq: number;
  query: string;
  hash: string;
  createdAt: string;
}

export default function VerifyPage() {
  const session = useSession();
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState<ReceiptMeta[]>([]);
  const [fingerprint, setFingerprint] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ fingerprint: string }>("/api/receipts/pubkey")
      .then((data) => setFingerprint(data.fingerprint))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!session.user) return;
    apiFetch<{ receipts: ReceiptMeta[] }>("/api/receipts")
      .then((data) => setOwn(data.receipts))
      .catch(() => undefined);
  }, [session.user]);

  async function verify() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const parsed = JSON.parse(raw) as unknown;
      const receipts = Array.isArray(parsed) ? parsed : [parsed];
      const data = await apiFetch<VerifyResponse>("/api/receipts/verify", {
        method: "POST",
        body: JSON.stringify({ receipts }),
      });
      setResult(data);
    } catch (caught) {
      setError(caught instanceof SyntaxError ? "That is not valid JSON." : caught instanceof Error ? caught.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function download(id: string) {
    try {
      const data = await apiFetch<{ receipt: unknown }>(`/api/receipts/${id}`);
      const blob = new Blob([JSON.stringify(data.receipt, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `finder-receipt-${id}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not download.");
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <p className="label">Receipts</p>
        <h1 className="font-serif text-2xl font-semibold">Verify a trust receipt</h1>
        <p className="mt-1 max-w-2xl text-[13px] text-mute">
          Paste an exported receipt (or an array forming a chain). Finder checks canonical JSON, SHA-256, the Ed25519 signature, this instance's
          key fingerprint, sequence continuity and previous-hash linkage — entirely locally.
        </p>
      </div>

      <div className="panel p-4">
        <label htmlFor="receipt-json" className="label">
          Receipt JSON
        </label>
        <textarea
          id="receipt-json"
          className="input mt-1 min-h-[180px] font-mono text-[11px]"
          placeholder='{"seq":1,"payload":"…","signature":"…","hash":"…","prevHash":"GENESIS"}'
          value={raw}
          onChange={(event) => setRaw(event.target.value)}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void verify()} disabled={busy || raw.trim().length === 0}>
            {busy ? "Verifying…" : "Verify"}
          </button>
          <label className="btn cursor-pointer">
            Load file
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (file) setRaw(await file.text());
              }}
            />
          </label>
          {fingerprint && <span className="ml-auto font-mono text-[10px] text-ink-500">instance key {fingerprint}</span>}
        </div>
        {error && <p className="mt-2 rounded-lg border border-rose/40 bg-rose/10 p-2 text-[12px] text-rose">{error}</p>}
      </div>

      {result && (
        <div className={`panel p-4 ${result.valid ? "border-acid/40" : "border-rose/40"}`}>
          <h2 className={`text-sm font-semibold ${result.valid ? "text-acid" : "text-rose"}`}>
            {result.valid ? "Valid chain" : "Not valid"}
          </h2>
          {result.chainReasons.length > 0 && (
            <ul className="mt-2 space-y-1 text-[12px] text-mute">
              {result.chainReasons.map((reason, index) => (
                <li key={index}>· {reason}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 space-y-2">
            {result.receipts.map((receipt) => (
              <div key={`${receipt.seq}-${receipt.hash}`} className="rounded-lg border border-ink-700 bg-ink-950/50 p-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`font-mono ${receipt.valid ? "text-acid" : "text-rose"}`}>#{receipt.seq} {receipt.valid ? "signature ok" : "failed"}</span>
                  <span className="truncate text-mute">{receipt.query}</span>
                  <span className="ml-auto text-ink-500">{receipt.issuedAt ? formatDateTime(receipt.issuedAt) : "unknown"}</span>
                </div>
                <p className="mt-1 break-all font-mono text-[10px] text-ink-500">{receipt.hash}</p>
                {receipt.reasons.length > 0 && <ul className="mt-1 text-rose">{receipt.reasons.map((reason, i) => <li key={i}>· {reason}</li>)}</ul>}
              </div>
            ))}
          </div>
          <p className="mt-3 border-t border-ink-800 pt-2 text-[11px] leading-relaxed text-mute">{result.disclaimer}</p>
        </div>
      )}

      <div className="panel p-4">
        <h2 className="text-sm font-semibold">What a receipt proves</h2>
        <ul className="mt-1 space-y-1 text-[12px] text-mute">
          <li>· Finder issued this exact record at the stated time, with these sources and scores.</li>
          <li>· Nobody altered it after signing; the chain links it to your previous receipt.</li>
          <li>· The record has not been silently swapped for another search.</li>
        </ul>
        <h2 className="mt-3 text-sm font-semibold">What it does not prove</h2>
        <ul className="mt-1 space-y-1 text-[12px] text-mute">
          <li>· That the cited sources are true, independent, or still online.</li>
          <li>· That the synthesis is correct, or that no relevant source was missed.</li>
          <li>· That the trust score is objective — it is a documented heuristic and can be gamed.</li>
        </ul>
      </div>

      {session.user && own.length > 0 && (
        <div className="panel p-4">
          <h2 className="text-sm font-semibold">Your receipts</h2>
          <ul className="mt-2 space-y-1 text-[12px]">
            {own.map((receipt) => (
              <li key={receipt.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-800 p-2">
                <span className="font-mono text-ink-500">#{receipt.seq}</span>
                <span className="min-w-0 flex-1 truncate">{receipt.query}</span>
                <span className="text-[10px] text-ink-500">{formatDateTime(receipt.createdAt)}</span>
                <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => void download(receipt.id)}>
                  Download
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
