import { createHash } from "node:crypto";
import { db } from "./db";
import { ApiError } from "./errors";
import { emptyBoardState, normalizeBoardState, writeBoardState } from "./boards";
import { decryptJson } from "./crypto";

export function hashExtensionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface ExtensionItemInput {
  url: string;
  title: string;
  lens?: string;
  trustScore?: number;
  publishedAt?: string | null;
}

/**
 * Validate a Bearer token (single use, short TTL, board scope) and append the
 * item to the board graph. Tokens are consumed before the write so a replay
 * cannot add twice; failures still consume the token.
 */
export async function consumeExtensionToken(
  token: string,
  item: ExtensionItemInput,
): Promise<{ boardId: string | null; nodeId: string }> {
  const row = await db.extensionToken.findUnique({ where: { tokenHash: hashExtensionToken(token) } });
  if (!row) throw new ApiError(401, "invalid_token", "Unknown extension token.");
  if (row.usedAt) throw new ApiError(401, "token_used", "This extension token was already used.");
  if (row.expiresAt.getTime() <= Date.now()) throw new ApiError(401, "token_expired", "Extension token expired.");
  if (row.scope !== "board:write") throw new ApiError(403, "scope", "Token lacks board:write scope.");

  await db.extensionToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  if (!row.boardId) return { boardId: null, nodeId: "" };

  const board = await db.board.findUnique({ where: { id: row.boardId }, include: { members: { where: { userId: row.userId } } } });
  if (!board) throw new ApiError(404, "not_found", "Board no longer exists.");
  const canEdit = board.ownerId === row.userId || board.members.some((member) => member.role === "editor");
  if (!canEdit) throw new ApiError(403, "forbidden", "You no longer have edit access to that board.");

  let state;
  try {
    state = decryptJson<ReturnType<typeof emptyBoardState>>(board.stateCipher);
  } catch {
    state = emptyBoardState();
  }
  const nodeId = `ext-${Date.now().toString(36)}`;
  const next = normalizeBoardState({
    ...state,
    nodes: [
      ...state.nodes,
      {
        id: nodeId,
        sourceId: nodeId,
        url: item.url,
        title: item.title,
        lens: item.lens ?? "info",
        trustScore: item.trustScore ?? 0,
        publishedAt: item.publishedAt ?? null,
        x: Math.round((state.nodes.length % 8) * 90),
        y: Math.round(Math.floor(state.nodes.length / 8) * 90),
        cluster: "extension",
        tags: ["extension"],
      },
    ],
  });
  await writeBoardState(board.id, next);
  return { boardId: board.id, nodeId };
}
