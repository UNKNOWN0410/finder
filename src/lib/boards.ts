import { decryptJson, encryptJson } from "./crypto";
import { db } from "./db";
import { ApiError } from "./errors";

export type BoardRole = "owner" | "editor" | "viewer";

export interface BoardState {
  version: 1;
  nodes: Array<{
    id: string;
    sourceId: string;
    url: string;
    title: string;
    lens: string;
    trustScore: number;
    publishedAt: string | null;
    x: number;
    y: number;
    cluster: string;
    tags: string[];
  }>;
  links: Array<{ from: string; to: string; label?: string }>;
  tags: string[];
  updatedAt: string;
}

export const EMPTY_BOARD_STATE: BoardState = { version: 1, nodes: [], links: [], tags: [], updatedAt: "" };

export const MAX_BOARD_STATE_BYTES = 1_500_000;

export function emptyBoardState(): BoardState {
  return { ...EMPTY_BOARD_STATE, nodes: [], links: [], tags: [], updatedAt: new Date().toISOString() };
}

/** Validate the client-supplied board graph before it is encrypted at rest. */
export function normalizeBoardState(input: unknown): BoardState {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "invalid_state", "Board state must be an object.");
  }
  const raw = input as Record<string, unknown>;
  if (JSON.stringify(raw).length > MAX_BOARD_STATE_BYTES) {
    throw new ApiError(413, "state_too_large", "Board state exceeds 1.5 MB.");
  }
  const nodesRaw = Array.isArray(raw.nodes) ? raw.nodes : [];
  if (nodesRaw.length > 600) throw new ApiError(400, "too_many_nodes", "Boards are capped at 600 nodes.");
  let nodeIndex = 0;
  const nodes = nodesRaw.map((entry) => {
    const node = (entry ?? {}) as Record<string, unknown>;
    const id = String(node.id ?? `n${nodeIndex++}`).slice(0, 80);
    return {
      id,
      sourceId: String(node.sourceId ?? "").slice(0, 40),
      url: String(node.url ?? "").slice(0, 2000),
      title: String(node.title ?? "Untitled").slice(0, 300),
      lens: String(node.lens ?? "info").slice(0, 20),
      trustScore: Math.min(100, Math.max(0, Number(node.trustScore) || 0)),
      publishedAt: typeof node.publishedAt === "string" ? node.publishedAt.slice(0, 40) : null,
      x: Math.min(10_000, Math.max(-10_000, Number(node.x) || 0)),
      y: Math.min(10_000, Math.max(-10_000, Number(node.y) || 0)),
      cluster: String(node.cluster ?? "unsorted").slice(0, 80),
      tags: Array.isArray(node.tags) ? node.tags.slice(0, 12).map((tag) => String(tag).slice(0, 40)) : [],
    };
  });
  const ids = new Set(nodes.map((node) => node.id));
  const linksRaw = Array.isArray(raw.links) ? raw.links : [];
  const links = linksRaw
    .slice(0, 1200)
    .map((entry) => {
      const link = (entry ?? {}) as Record<string, unknown>;
      return { from: String(link.from ?? ""), to: String(link.to ?? ""), label: link.label ? String(link.label).slice(0, 80) : undefined };
    })
    .filter((link) => ids.has(link.from) && ids.has(link.to) && link.from !== link.to);
  const tags = Array.isArray(raw.tags) ? raw.tags.slice(0, 200).map((tag) => String(tag).slice(0, 40)) : [];
  return { version: 1, nodes, links, tags, updatedAt: new Date().toISOString() };
}

export interface BoardAccess {
  id: string;
  name: string;
  role: BoardRole;
  ownerId: string | null;
  state: BoardState;
  updatedAt: string;
}

export async function getBoardAccess(boardId: string, userId: string): Promise<BoardAccess> {
  const board = await db.board.findUnique({
    where: { id: boardId },
    include: { members: { where: { userId } } },
  });
  if (!board) throw new ApiError(404, "not_found", "Board not found.");
  const isOwner = board.ownerId === userId;
  const membership = board.members[0];
  if (!isOwner && !membership) throw new ApiError(403, "forbidden", "You do not have access to this board.");
  const role: BoardRole = isOwner ? "owner" : membership?.role === "editor" ? "editor" : "viewer";
  let state: BoardState;
  try {
    state = decryptJson<BoardState>(board.stateCipher);
  } catch {
    state = emptyBoardState();
  }
  return {
    id: board.id,
    name: board.name,
    role,
    ownerId: board.ownerId,
    state,
    updatedAt: board.updatedAt.toISOString(),
  };
}

export async function writeBoardState(boardId: string, state: BoardState): Promise<void> {
  await db.board.update({ where: { id: boardId }, data: { stateCipher: encryptJson(state) } });
}
