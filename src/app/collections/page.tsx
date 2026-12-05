"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, csrfHeaders, useSession } from "@/lib/client/api";
import { formatDate, hostOf } from "@/lib/format";
import { lensMeta } from "@/lib/lens-meta";

interface Item {
  id: string;
  url: string;
  title: string;
  lens: string;
  trustScore: number;
  publishedAt: string | null;
  createdAt: string;
}

interface Collection {
  id: string;
  name: string;
  itemCount: number;
  updatedAt: string;
  items: Item[];
}

export default function CollectionsPage() {
  const session = useSession();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (search: string) => {
      if (!session.user) return;
      setLoading(true);
      try {
        const data = await apiFetch<{ collections: Collection[] }>(`/api/collections${search ? `?q=${encodeURIComponent(search)}` : ""}`);
        setCollections(data.collections);
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not load collections.");
      } finally {
        setLoading(false);
      }
    },
    [session.user],
  );

  useEffect(() => {
    if (session.user) void load("");
  }, [session.user, load]);

  async function removeItem(collectionId: string, itemId: string) {
    if (!session.csrfToken) return;
    try {
      await apiFetch(`/api/collections/${collectionId}/items/${itemId}`, {
        method: "DELETE",
        headers: csrfHeaders(session.csrfToken),
      });
      await load(q);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove item.");
    }
  }

  async function removeCollection(id: string, name: string) {
    if (!session.csrfToken) return;
    if (!window.confirm(`Delete “${name}” and every saved item? This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/collections/${id}`, { method: "DELETE", headers: csrfHeaders(session.csrfToken) });
      await load(q);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete collection.");
    }
  }

  if (session.loading) return <p className="mt-10 text-sm text-mute">Loading…</p>;
  if (!session.user) {
    return (
      <div className="panel mx-auto mt-10 max-w-lg p-6 text-center">
        <h1 className="text-lg font-semibold">Collections need an account</h1>
        <p className="mt-1 text-[13px] text-mute">Sign in to save sources. Names and payloads are encrypted at rest.</p>
        <a href="/login" className="btn btn-primary mt-4 inline-flex">
          Sign in
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="label">Library</p>
          <h1 className="font-serif text-2xl font-semibold">Collections</h1>
        </div>
        <form
          className="ml-auto flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void load(q);
          }}
        >
          <input className="input w-56" placeholder="Search name, title, url, lens" value={q} onChange={(event) => setQ(event.target.value)} />
          <button type="submit" className="btn" disabled={loading}>
            Search
          </button>
        </form>
        <form
          className="flex gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const name = form.get("name");
            if (typeof name !== "string" || !name.trim() || !session.csrfToken) return;
            try {
              await apiFetch("/api/collections", {
                method: "POST",
                headers: csrfHeaders(session.csrfToken),
                body: JSON.stringify({ name }),
              });
              (event.target as HTMLFormElement).reset();
              await load(q);
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Could not create collection.");
            }
          }}
        >
          <input name="name" className="input w-48" placeholder="New collection" maxLength={120} />
          <button type="submit" className="btn btn-primary">
            Create
          </button>
        </form>
      </div>

      {error && <p className="rounded-lg border border-rose/40 bg-rose/10 p-2 text-[12px] text-rose">{error}</p>}
      {collections.length === 0 && !loading && (
        <div className="panel p-8 text-center text-sm text-mute">
          No collections yet. Search for something and press “Save” on a card.
        </div>
      )}

      {collections.map((collection) => (
        <section key={collection.id} className="panel p-4">
          <header className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{collection.name}</h2>
            <span className="font-mono text-[10px] text-ink-500">{collection.itemCount} items</span>
            <div className="ml-auto flex gap-1.5">
              <a className="btn px-2 py-1 text-[11px]" href={`/api/collections/${collection.id}/export?format=md`}>
                Export .md
              </a>
              <a className="btn px-2 py-1 text-[11px]" href={`/api/collections/${collection.id}/export?format=pdf`}>
                Export .pdf
              </a>
              <button type="button" className="btn border-rose/40 px-2 py-1 text-[11px] text-rose" onClick={() => void removeCollection(collection.id, collection.name)}>
                Delete
              </button>
            </div>
          </header>
          <ul className="mt-3 space-y-2">
            {collection.items.map((item) => (
              <li key={item.id} className="flex items-start gap-2 rounded-lg border border-ink-800 bg-ink-950/40 p-2">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: lensMeta(item.lens).color }} />
                <div className="min-w-0 flex-1">
                  <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="text-[12.5px] font-medium hover:text-acid">
                    {item.title}
                  </a>
                  <p className="text-[10px] text-ink-500">
                    {hostOf(item.url)} · trust {item.trustScore.toFixed(1)} · {item.publishedAt ? formatDate(item.publishedAt) : "date unknown"}
                  </p>
                </div>
                <button type="button" className="text-[11px] text-ink-500 hover:text-rose" onClick={() => void removeItem(collection.id, item.id)} aria-label={`Remove ${item.title}`}>
                  Remove
                </button>
              </li>
            ))}
            {collection.items.length === 0 && <li className="text-[12px] text-ink-500">Empty.</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
