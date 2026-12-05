"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, csrfHeaders, useSession } from "@/lib/client/api";
import type { BoardAccess, BoardNode, BoardState } from "@/lib/client/board-types";
import { formatDate, hostOf } from "@/lib/format";
import { lensMeta } from "@/lib/lens-meta";

const Board3D = dynamic(() => import("./Board3D"), {
  ssr: false,
  loading: () => <div className="grid h-[68vh] place-items-center rounded-xl border border-ink-700 bg-ink-950 text-sm text-mute">Loading 3D…</div>,
});

interface Member {
  userId: string;
  email: string;
  name: string | null;
  role: string;
}

function runLayout(nodes: BoardNode[]): Promise<BoardNode[]> {
  return new Promise((resolve) => {
    if (typeof Worker === "undefined") return resolve(nodes);
    const source = `
      self.onmessage = (event) => {
        const nodes = event.data;
        const groups = new Map();
        for (const node of nodes) {
          if (!groups.has(node.cluster)) groups.set(node.cluster, []);
          groups.get(node.cluster).push(node);
        }
        const out = [];
        let lane = 0;
        for (const [cluster, list] of groups) {
          list.sort((a, b) => b.trustScore - a.trustScore);
          list.forEach((node, index) => {
            out.push({ ...node, x: 80 + lane * 300 + (index % 4) * 68, y: 80 + Math.floor(index / 4) * 78, cluster });
          });
          lane += 1;
        }
        self.postMessage(out);
      };
    `;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const worker = new Worker(url);
    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(nodes);
    }, 4000);
    worker.onmessage = (event: MessageEvent<BoardNode[]>) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(event.data);
    };
    worker.postMessage(nodes);
  });
}

export function BoardWindow() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const session = useSession();
  const [board, setBoard] = useState<BoardAccess | null>(null);
  const [nodes, setNodes] = useState<BoardNode[]>([]);
  const [links, setLinks] = useState<BoardState["links"]>([]);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [clusterFilter, setClusterFilter] = useState<string>("all");
  const [tagQuery, setTagQuery] = useState("");
  const [threeD, setThreeD] = useState(false);
  const [visible, setVisible] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [shareEmail, setShareEmail] = useState("");
  const [shareRole, setShareRole] = useState<"viewer" | "editor">("viewer");
  const dragRef = useRef<{ id: string; startX: number; startY: number; nodeX: number; nodeY: number; moved: boolean } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const remote = useRef(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ board: BoardAccess }>(`/api/boards/${id}`)
      .then((data) => {
        if (!active) return;
        setBoard(data.board);
        setNodes(data.board.state.nodes);
        setLinks(data.board.state.links);
        setName(data.board.name);
      })
      .catch((caught) => active && setError(caught instanceof Error ? caught.message : "Could not load board."));
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`finder-board:${id}`);
    channel.onmessage = (event: MessageEvent<{ type: string; state?: BoardState }>) => {
      if (event.data?.type !== "state" || !event.data.state) return;
      remote.current = true;
      setNodes(event.data.state.nodes);
      setLinks(event.data.state.links);
      setDirty(false);
      setStatus("Synced from another window");
      setTimeout(() => remote.current = false, 60);
    };
    channelRef.current = channel;
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [id]);

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!board) return;
    apiFetch<{ members: Member[] }>(`/api/boards/${id}/members`)
      .then((data) => setMembers(data.members))
      .catch(() => undefined);
  }, [board, id]);

  const canEdit = board?.role === "owner" || board?.role === "editor";

  const save = useCallback(
    async (announce = true) => {
      if (!board || !canEdit || !session.csrfToken) return;
      setSaving(true);
      try {
        const state: BoardState = { version: 1, nodes, links, tags: [...new Set(nodes.flatMap((node) => node.tags))], updatedAt: new Date().toISOString() };
        await apiFetch(`/api/boards/${id}`, {
          method: "PATCH",
          headers: csrfHeaders(session.csrfToken),
          body: JSON.stringify({ state }),
        });
        setDirty(false);
        if (announce) setStatus("Saved");
        channelRef.current?.postMessage({ type: "state", state });
      } catch (caught) {
        setStatus(caught instanceof Error ? caught.message : "Could not save.");
      } finally {
        setSaving(false);
      }
    },
    [board, canEdit, session.csrfToken, nodes, links, id],
  );

  const clusters = useMemo(() => [...new Set(nodes.map((node) => node.cluster))].sort(), [nodes]);
  const visibleNodes = useMemo(() => {
    const query = tagQuery.trim().toLowerCase();
    return nodes.filter((node) => {
      if (clusterFilter !== "all" && node.cluster !== clusterFilter) return false;
      if (!query) return true;
      return node.tags.some((tag) => tag.toLowerCase().includes(query)) || node.title.toLowerCase().includes(query);
    });
  }, [nodes, clusterFilter, tagQuery]);
  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
  const selectedNode = nodes.find((node) => node.id === selected) ?? null;

  function mutateNode(nodeId: string, patch: Partial<BoardNode>) {
    setNodes((current) => current.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)));
    setDirty(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <p className="label">Board · {board?.role ?? "…"}</p>
          <h1 className="font-serif text-2xl font-semibold">{name || "Loading board…"}</h1>
        </div>
        <span className="font-mono text-[11px] text-ink-500">{nodes.length} nodes · {links.length} links</span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button type="button" className={`btn px-2.5 py-1 text-[11px] ${threeD ? "border-acid/60 text-acid" : ""}`} onClick={() => setThreeD((value) => !value)}>
            {threeD ? "2D board" : "3D board"}
          </button>
          <button type="button" className="btn px-2.5 py-1 text-[11px]" onClick={() => void runLayout(nodes).then((out) => { setNodes(out); setDirty(true); })} disabled={!canEdit}>
            Auto-layout
          </button>
          <button type="button" className="btn px-2.5 py-1 text-[11px]" onClick={() => setZoom(1)}>
            Reset zoom
          </button>
          <button type="button" className={`btn px-2.5 py-1 text-[11px] ${dirty ? "border-acid/60 text-acid" : ""}`} onClick={() => void save()} disabled={!canEdit || saving}>
            {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg border border-rose/40 bg-rose/10 p-2 text-[12px] text-rose">{error}</p>}
      {status && <p className="text-[11px] text-ink-500">{status}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`chip ${clusterFilter === "all" ? "chip-active" : ""}`} onClick={() => setClusterFilter("all")}>
          All clusters
        </button>
        {clusters.map((cluster) => (
          <button key={cluster} type="button" className={`chip ${clusterFilter === cluster ? "chip-active" : ""}`} onClick={() => setClusterFilter(cluster)}>
            {cluster}
          </button>
        ))}
        <input className="input ml-auto w-44" placeholder="Filter tags/title" value={tagQuery} onChange={(event) => setTagQuery(event.target.value)} />
        <div className="flex items-center gap-1">
          <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => setZoom((z) => Math.max(0.4, z - 0.15))}>
            −
          </button>
          <span className="w-10 text-center font-mono text-[10px] text-ink-500">{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => setZoom((z) => Math.min(2, z + 0.15))}>
            +
          </button>
        </div>
      </div>

      {threeD ? (
        <Board3D nodes={visibleNodes} links={links} visible={visible} onSelect={(nodeId) => setSelected(nodeId)} />
      ) : (
        <div
          className="relative h-[68vh] overflow-hidden rounded-xl border border-ink-700 bg-ink-950"
          onPointerDown={(event) => {
            if (event.target !== event.currentTarget && (event.target as HTMLElement).dataset.node !== "true") return;
            panRef.current = { startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y };
          }}
          onPointerMove={(event) => {
            if (dragRef.current) {
              const drag = dragRef.current;
              drag.moved = drag.moved || Math.abs(event.clientX - drag.startX) > 2 || Math.abs(event.clientY - drag.startY) > 2;
              mutateNode(drag.id, {
                x: drag.nodeX + (event.clientX - drag.startX) / zoom,
                y: drag.nodeY + (event.clientY - drag.startY) / zoom,
              });
              return;
            }
            if (panRef.current) {
              setPan({
                x: panRef.current.panX + (event.clientX - panRef.current.startX),
                y: panRef.current.panY + (event.clientY - panRef.current.startY),
              });
            }
          }}
          onPointerUp={() => {
            if (dragRef.current?.moved) void save(false);
            dragRef.current = null;
            panRef.current = null;
          }}
          onPointerLeave={() => {
            dragRef.current = null;
            panRef.current = null;
          }}
          role="application"
          aria-label="2D board canvas"
        >
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            <svg className="absolute left-0 top-0 overflow-visible" width="4000" height="4000" aria-hidden="true">
              {links
                .filter((link) => visibleIds.has(link.from) && visibleIds.has(link.to))
                .map((link, index) => {
                  const a = nodes.find((node) => node.id === link.from);
                  const b = nodes.find((node) => node.id === link.to);
                  if (!a || !b) return null;
                  return (
                    <line
                      key={`${link.from}-${link.to}-${index}`}
                      x1={a.x + 78}
                      y1={a.y + 26}
                      x2={b.x + 78}
                      y2={b.y + 26}
                      stroke={selected && (link.from === selected || link.to === selected) ? "#c9f45b" : "#2a3854"}
                      strokeWidth="1.4"
                      strokeDasharray="4 4"
                    />
                  );
                })}
            </svg>
            {visibleNodes.map((node) => {
              const meta = lensMeta(node.lens);
              const active = node.id === selected;
              return (
                <div
                  key={node.id}
                  data-node="true"
                  className={`absolute w-[156px] cursor-grab select-none rounded-xl border bg-ink-900/95 p-2 shadow-card ${active ? "border-acid/70" : "border-ink-700"}`}
                  style={{ left: node.x, top: node.y, borderLeft: `3px solid ${meta.color}` }}
                  onPointerDown={(event) => {
                    if (!canEdit) return;
                    event.stopPropagation();
                    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
                    dragRef.current = { id: node.id, startX: event.clientX, startY: event.clientY, nodeX: node.x, nodeY: node.y, moved: false };
                  }}
                  onClick={() => setSelected(node.id)}
                  title={node.title}
                >
                  <p className="line-clamp-2 text-[11px] font-medium leading-snug">{node.title}</p>
                  <p className="mt-1 flex items-center justify-between text-[9px] text-ink-500">
                    <span>{hostOf(node.url)}</span>
                    <span className="font-mono">{Math.round(node.trustScore)}</span>
                  </p>
                  {node.tags.length > 0 && <p className="mt-0.5 truncate text-[9px] text-acid/70">#{node.tags.join(" #")}</p>}
                </div>
              );
            })}
          </div>
          {visibleNodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-ink-500">No nodes yet. Send results from a search.</div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="panel p-4">
          <h2 className="text-sm font-semibold">Selected node</h2>
          {selectedNode ? (
            <div className="mt-2 space-y-2 text-[12px]">
              <a href={selectedNode.url} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-paper hover:text-acid">
                {selectedNode.title}
              </a>
              <p className="text-[11px] text-ink-500">
                {hostOf(selectedNode.url)} · {formatDate(selectedNode.publishedAt)} · trust {selectedNode.trustScore.toFixed(1)}
              </p>
              <label className="block text-[11px] text-mute">
                Cluster
                <input
                  className="input mt-1"
                  value={selectedNode.cluster}
                  disabled={!canEdit}
                  onChange={(event) => mutateNode(selectedNode.id, { cluster: event.target.value })}
                />
              </label>
              <label className="block text-[11px] text-mute">
                Tags (comma separated)
                <input
                  className="input mt-1"
                  value={selectedNode.tags.join(", ")}
                  disabled={!canEdit}
                  onChange={(event) =>
                    mutateNode(selectedNode.id, {
                      tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean),
                    })
                  }
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="btn px-2 py-1 text-[11px]"
                  disabled={!canEdit}
                  onClick={() => {
                    const target = nodes.find((node) => node.id !== selectedNode.id);
                    if (!target) return;
                    setLinks((current) => [...current, { from: selectedNode.id, to: target.id }].slice(0, 1200));
                    setDirty(true);
                  }}
                >
                  Link to first other node
                </button>
                <button
                  type="button"
                  className="btn border-rose/40 px-2 py-1 text-[11px] text-rose"
                  disabled={!canEdit}
                  onClick={() => {
                    setNodes((current) => current.filter((node) => node.id !== selectedNode.id));
                    setLinks((current) => current.filter((link) => link.from !== selectedNode.id && link.to !== selectedNode.id));
                    setSelected(null);
                    setDirty(true);
                  }}
                >
                  Delete node
                </button>
                <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => setSelected(null)}>
                  Deselect
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-[12px] text-mute">Click a node to edit its cluster, tags or links. Drag to rearrange; the canvas pans on empty space.</p>
          )}
        </div>

        <div className="panel p-4">
          <h2 className="text-sm font-semibold">Sharing</h2>
          <p className="mt-1 text-[11px] text-mute">Roles: viewer (read-only), editor (change graph). Only the owner can invite.</p>
          <ul className="mt-2 space-y-1 text-[11px]">
            {members.map((member) => (
              <li key={member.userId} className="flex items-center gap-2">
                <span className="truncate">{member.email}</span>
                <span className="ml-auto font-mono text-ink-500">{member.role}</span>
                {board?.role === "owner" && (
                  <button
                    type="button"
                    className="text-ink-500 hover:text-rose"
                    onClick={async () => {
                      if (!session.csrfToken) return;
                      await apiFetch(`/api/boards/${id}/members?userId=${encodeURIComponent(member.userId)}`, {
                        method: "DELETE",
                        headers: csrfHeaders(session.csrfToken),
                      }).catch(() => undefined);
                      setMembers((current) => current.filter((item) => item.userId !== member.userId));
                    }}
                    aria-label={`Remove ${member.email}`}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {members.length === 0 && <li className="text-ink-500">No collaborators.</li>}
          </ul>
          {board?.role === "owner" && (
            <form
              className="mt-3 flex gap-1.5"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!session.csrfToken) return;
                try {
                  const data = await apiFetch<{ member: Member }>(`/api/boards/${id}/members`, {
                    method: "POST",
                    headers: csrfHeaders(session.csrfToken),
                    body: JSON.stringify({ email: shareEmail, role: shareRole }),
                  });
                  setMembers((current) => [...current.filter((item) => item.userId !== data.member.userId), data.member]);
                  setShareEmail("");
                  setStatus(`Shared with ${data.member.email} as ${data.member.role}`);
                } catch (caught) {
                  setStatus(caught instanceof Error ? caught.message : "Could not share.");
                }
              }}
            >
              <input type="email" className="input" placeholder="collaborator@example.com" value={shareEmail} onChange={(event) => setShareEmail(event.target.value)} required />
              <select className="input w-24" value={shareRole} onChange={(event) => setShareRole(event.target.value as "viewer" | "editor")}>
                <option value="viewer">viewer</option>
                <option value="editor">editor</option>
              </select>
              <button type="submit" className="btn px-2 text-[11px]">
                Invite
              </button>
            </form>
          )}
          {board?.role === "owner" && (
            <form
              className="mt-3 flex gap-1.5"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!session.csrfToken || !name.trim()) return;
                try {
                  await apiFetch(`/api/boards/${id}`, {
                    method: "PATCH",
                    headers: csrfHeaders(session.csrfToken),
                    body: JSON.stringify({ name }),
                  });
                  setStatus("Renamed");
                } catch (caught) {
                  setStatus(caught instanceof Error ? caught.message : "Could not rename.");
                }
              }}
            >
              <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
              <button type="submit" className="btn px-2 text-[11px]">
                Rename
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
