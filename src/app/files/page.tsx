"use client";

import { useEffect, useState } from "react";
import { apiFetch, csrfHeaders, useSession } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";

interface FileMeta {
  id: string;
  name: string;
  size: number;
  magic: string;
  verdict: string;
  detail: string;
  sha256: string;
  createdAt: string;
}

interface ScanResponse {
  file: FileMeta;
  note: string;
}

const VERDICT_STYLE: Record<string, string> = {
  unscanned: "border-ember/40 text-ember",
  clean: "border-acid/40 text-acid",
  suspicious: "border-ember/40 text-ember",
  blocked: "border-rose/50 text-rose",
  "known-malware": "border-rose/60 text-rose",
};

export default function FilesPage() {
  const session = useSession();
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [parsed, setParsed] = useState<{ fileId: string; pages: number; chars: number; truncated: boolean; text: string; notice: string } | null>(null);

  async function load() {
    try {
      const data = await apiFetch<{ files: FileMeta[] }>("/api/files/scan");
      setFiles(data.files);
    } catch {
      // ignore list errors; upload still works
    }
  }

  useEffect(() => {
    if (session.user) void load();
  }, [session.user]);

  async function upload(file: File) {
    if (!session.csrfToken) return;
    setBusy(true);
    setError(null);
    setScan(null);
    setParsed(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const data = await apiFetch<ScanResponse>("/api/files/scan", {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: form,
      });
      setScan(data);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function parsePdf(fileId: string) {
    if (!session.csrfToken || !consent) return;
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<typeof parsed>(`/api/files/${fileId}/parse`, {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify({ consent: true }),
      });
      setParsed(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not parse that PDF.");
    } finally {
      setBusy(false);
    }
  }

  if (session.loading) return <p className="mt-10 text-sm text-mute">Loading…</p>;
  if (!session.user) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-6 text-center">
        <h1 className="text-lg font-semibold">File scanning needs an account</h1>
        <p className="mt-1 text-[13px] text-mute">Sign in to quarantine and hash files. Nothing is scanned by a third party without consent.</p>
        <a href="/login" className="btn btn-primary mt-4 inline-flex">Sign in</a>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <p className="label">Quarantine</p>
        <h1 className="font-serif text-2xl font-semibold">Files</h1>
        <p className="mt-1 text-[13px] text-mute">
          Type is decided by magic bytes, not the filename. Files are hashed, stored 0600, and never auto-opened. PDF text extraction is explicit and isolated.
        </p>
      </div>

      <div className="panel p-4">
        <label className="label" htmlFor="file-input">Upload a file (max 10 MB)</label>
        <input
          id="file-input"
          type="file"
          className="mt-2 block w-full cursor-pointer rounded-xl border border-dashed border-ink-600 bg-ink-950/50 p-6 text-sm text-mute file:mr-3 file:rounded-lg file:border-0 file:bg-ink-700 file:px-3 file:py-1.5 file:text-xs file:text-paper"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
            event.target.value = "";
          }}
          disabled={busy}
        />
        {busy && <p className="mt-2 text-[12px] text-mute">Working…</p>}
        {error && <p className="mt-2 rounded-lg border border-rose/40 bg-rose/10 p-2 text-[12px] text-rose">{error}</p>}

        {scan && (
          <div className="mt-3 rounded-xl border border-ink-700 bg-ink-950/60 p-3 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{scan.file.name}</span>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase ${VERDICT_STYLE[scan.file.verdict] ?? "border-ink-600 text-mute"}`}>
                {scan.file.verdict}
              </span>
              <span className="font-mono text-[10px] text-ink-500">{scan.file.magic}</span>
              <span className="ml-auto text-[10px] text-ink-500">{(scan.file.size / 1024).toFixed(1)} KB</span>
            </div>
            <p className="mt-1 text-mute">{scan.file.detail}</p>
            <p className="mt-1 break-all font-mono text-[10px] text-ink-500">sha256 {scan.file.sha256}</p>
            <p className="mt-1 text-[11px] text-ember">{scan.note}</p>
            {scan.file.magic === "pdf" && scan.file.verdict !== "blocked" && scan.file.verdict !== "known-malware" && (
              <div className="mt-2 border-t border-ink-800 pt-2">
                <label className="flex items-start gap-2 text-[11px] text-mute">
                  <input type="checkbox" className="mt-0.5 accent-acid" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                  <span>I consent to extracting text from this untrusted PDF in an isolated, memory-capped worker. Finder will not render or execute it.</span>
                </label>
                <button type="button" className="btn mt-2 px-2 py-1 text-[11px]" disabled={!consent || busy} onClick={() => void parsePdf(scan.file.id)}>
                  Extract PDF text
                </button>
              </div>
            )}
          </div>
        )}

        {parsed && (
          <div className="mt-3 rounded-xl border border-ink-700 p-3 text-[12px]">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
              <span>{parsed.pages} pages</span>
              <span>{parsed.chars} chars</span>
              {parsed.truncated && <span className="text-ember">truncated</span>}
              <span className="ml-auto">isolated worker</span>
            </div>
            <pre className="scroll-thin mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-ink-950/70 p-2 font-mono text-[10.5px] text-mute">{parsed.text}</pre>
            <p className="mt-1 text-[10px] text-ember">{parsed.notice}</p>
          </div>
        )}
      </div>

      <section className="panel p-4">
        <h2 className="text-sm font-semibold">Recent scans</h2>
        <ul className="mt-2 space-y-1 text-[11px]">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-800 p-2">
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className={`rounded-full border px-1.5 py-0.5 text-[9px] uppercase ${VERDICT_STYLE[file.verdict] ?? "border-ink-600 text-mute"}`}>{file.verdict}</span>
              <span className="font-mono text-[9px] text-ink-500">{file.magic}</span>
              <span className="text-[9px] text-ink-500">{formatDateTime(file.createdAt)}</span>
            </li>
          ))}
          {files.length === 0 && <li className="text-ink-500">No files scanned yet.</li>}
        </ul>
      </section>

      <section className="panel p-4 text-[11px] leading-relaxed text-mute">
        <h2 className="text-sm font-semibold text-paper">What we deliberately do not do</h2>
        <ul className="mt-1 space-y-1">
          <li>· We do not upload your file to VirusTotal/MalwareBazaar without an explicit, separate consent step (not wired in this build).</li>
          <li>· We do not claim a hash lookup means a file is safe; “unscanned” is honest, not clean.</li>
          <li>· We do not open, preview or execute uploads; even PDF text extraction runs in a separate process with no secrets in its environment.</li>
        </ul>
      </section>
    </div>
  );
}
