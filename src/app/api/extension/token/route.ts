import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { hashExtensionToken } from "@/lib/extension";
import { extensionTokenSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function ttlMinutes(): number {
  const value = Number(process.env.EXTENSION_TOKEN_TTL_MINUTES ?? "10");
  return Number.isFinite(value) ? Math.min(Math.max(value, 1), 60) : 10;
}

/**
 * Mint a single-use, board-scoped token for the MV3 extension. The plaintext is
 * returned exactly once; only its SHA-256 is stored.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const parsed = extensionTokenSchema.safeParse((await request.json().catch(() => ({}))) ?? {});
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Invalid board id.");
    if (parsed.data.boardId) {
      const board = await db.board.findFirst({
        where: {
          id: parsed.data.boardId,
          OR: [{ ownerId: session.user.id }, { members: { some: { userId: session.user.id, role: "editor" } } }],
        },
      });
      if (!board) throw new ApiError(403, "forbidden", "You cannot write to that board.");
    }
    const open = await db.extensionToken.count({
      where: { userId: session.user.id, usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (open >= 10) throw new ApiError(429, "too_many_tokens", "Finish or let existing extension tokens expire.");

    const token = `fx_${randomBytes(24).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + ttlMinutes() * 60_000);
    await db.extensionToken.create({
      data: {
        tokenHash: hashExtensionToken(token),
        userId: session.user.id,
        boardId: parsed.data.boardId ?? null,
        scope: "board:write",
        expiresAt,
      },
    });
    await audit("extension.token", "Short-lived extension token minted", {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json(
      {
        token,
        scope: "board:write",
        boardId: parsed.data.boardId ?? null,
        expiresAt: expiresAt.toISOString(),
        note: "Single use. Sent only to the extension; never stored in plaintext by Finder.",
      },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
