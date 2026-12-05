"use client";

import { useEffect, useState } from "react";
import { apiFetch, csrfHeaders, useSession } from "@/lib/client/api";

interface BoardLite {
  id: string;
  name: string;
  role: string;
}

export default function ExtensionPage() {
  const session = useSession();
  const [boards, setBoards] = useState<BoardLite[]>([]);
  const [boardId, setBoardId] = useState("");
  const [token, setToken] = useState<{ token: string; expiresAt: string; note: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!session.user) return;
    apiFetch<{ boards: BoardLite[] }>("/api/boards")
      .then((data) => {
        setBoards(data.boards);
        if (data.boards[0]) setBoardId(data.boards[0].id);
      })
      .catch(() => undefined);
  }, [session.user]);

  async function mint() {
    if (!session.csrfToken) return;
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ token: string; expiresAt: string; note: string }>("/api/extension/token", {
        method: "POST",
        headers: csrfHeaders(session.csrfToken),
        body: JSON.stringify(boardId ? { boardId } : {}),
      });
      setToken(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not mint a token.");
    } finally {
      setBusy(false);
    }
  }

  if (session.loading) return <p className="mt-10 text-sm text-mute">Loading…</p>;
  if (!session.user) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-6 text-center">
        <h1 className="text-lg font-semibold">Pairing needs an account</h1>
        <a href="/login" className="btn btn-primary mt-4 inline-flex">Sign in</a>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <p className="label">Browser extension</p>
        <h1 className="font-serif text-2xl font-semibold">Send to board</h1>
        <p className="mt-1 text-[13px] text-mute">
          Load the unpacked MV3 extension in <code className="font-mono">extension/</code>, then pair it with a single-use, board-scoped token.
          The token expires in minutes and cannot read anything.
        </p>
      </div>

      <div className="panel p-4">
        <label htmlFor="board" className="label">Destination board</label>
        <div className="mt-1 flex flex-wrap gap-2">
          <select id="board" className="input flex-1" value={boardId} onChange={(event) => setBoardId(event.target.value)}>
            <option value="">No board (token only)</option>
            {boards.map((board) => (
              <option key={board.id} value={board.id}>
                {board.name} ({board.role})
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-primary" onClick={() => void mint()} disabled={busy}>
            {busy ? "Minting…" : "Mint pairing token"}
          </button>
        </div>
        {error && <p className="mt-2 text-[12px] text-rose">{error}</p>}
        {token && (
          <div className="mt-3 rounded-xl border border-acid/30 bg-acid/5 p-3">
            <p className="label text-acid">Single-use token — copy now</p>
            <code className="mt-1 block break-all rounded-lg bg-ink-950/70 p-2 font-mono text-[11px] text-paper">{token.token}</code>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-mute">
              <span>Expires {new Date(token.expiresAt).toISOString()}</span>
              <button
                type="button"
                className="btn px-2 py-1 text-[11px]"
                onClick={async () => {
                  await navigator.clipboard.writeText(token.token).catch(() => undefined);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-1 text-[10px] text-ink-500">{token.note}</p>
          </div>
        )}
      </div>

      <div className="panel p-4 text-[12px] leading-relaxed text-mute">
        <h2 className="text-sm font-semibold text-paper">Extension security properties</h2>
        <ul className="mt-1 space-y-1">
          <li>· Manifest V3, <code className="font-mono">activeTab</code> only — no broad host permissions, no content scripts.</li>
          <li>· No remote code, no eval; CSP restricts scripts to the extension package.</li>
          <li>· Sends only the current tab's title and URL to <code className="font-mono">/api/extension/items</code> with the Bearer token.</li>
          <li>· Token is single-use, expires quickly, and is scoped to <code className="font-mono">board:write</code>.</li>
          <li>· Cookies are never read; origin is recorded server-side for audit.</li>
        </ul>
      </div>
    </div>
  );
}
