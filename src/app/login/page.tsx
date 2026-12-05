"use client";

import { useState } from "react";
import { apiFetch, useSession } from "@/lib/client/api";

export default function LoginPage() {
  const session = useSession();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function demoLogin(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/auth/session", {
        method: "POST",
        body: JSON.stringify({ email, name: name || undefined }),
      });
      window.location.href = "/";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Login failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-10 max-w-lg">
      <div className="panel p-6">
        <h1 className="font-serif text-2xl font-semibold">Sign in to Finder</h1>
        <p className="mt-1 text-[13px] text-mute">
          Accounts unlock encrypted collections, shared boards, per-user budgets and signed trust receipts.
        </p>

        {session.githubConfigured && (
          <a href="/api/auth/github/start" className="btn mt-5 w-full justify-center">
            Continue with GitHub
          </a>
        )}

        {session.demoAuthEnabled ? (
          <form className="mt-5 space-y-3" onSubmit={demoLogin}>
            <div>
              <label htmlFor="email" className="label">
                Email
              </label>
              <input id="email" type="email" required maxLength={254} className="input mt-1" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
            </div>
            <div>
              <label htmlFor="name" className="label">
                Display name (optional)
              </label>
              <input id="name" type="text" maxLength={80} className="input mt-1" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            {error && <p className="text-[12px] text-rose">{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={busy}>
              {busy ? "Signing in…" : "Development sign-in"}
            </button>
            <p className="text-[10px] leading-relaxed text-ink-500">
              Demo sign-in exists only outside production (<code className="font-mono">ALLOW_DEMO_AUTH=true</code>). It creates an account for
              the email you type — use a throwaway address. Production requires GitHub OAuth.
            </p>
          </form>
        ) : (
          <p className="mt-4 text-[12px] text-mute">Demo sign-in is disabled. Configure GitHub OAuth in <code className="font-mono">.env</code> to continue.</p>
        )}

        <div className="mt-5 border-t border-ink-800 pt-3 text-[11px] leading-relaxed text-ink-500">
          Sessions are opaque random tokens stored hashed; cookies are HttpOnly, Secure in production, SameSite=Lax. State-changing requests
          need a CSRF token and same-origin check.
        </div>
      </div>
    </div>
  );
}
