import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { emptyBoardState, normalizeBoardState } from "@/lib/boards";
import { encryptJson } from "@/lib/crypto";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { boardCreateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    void request;
    const [owned, shared] = await Promise.all([
      db.board.findMany({ where: { ownerId: session.user.id }, orderBy: { updatedAt: "desc" } }),
      db.boardMember.findMany({
        where: { userId: session.user.id },
        include: { board: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    return Response.json(
      {
        boards: [
          ...owned.map((board) => ({
            id: board.id,
            name: board.name,
            role: "owner",
            updatedAt: board.updatedAt.toISOString(),
          })),
          ...shared.map((member) => ({
            id: member.board.id,
            name: member.board.name,
            role: member.role,
            updatedAt: member.board.updatedAt.toISOString(),
          })),
        ],
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const limit = await consumeRateLimit(`boards:${session.user.id}`, 30, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Too many board changes.");
    const parsed = boardCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Board needs a name.");
    const count = await db.board.count({ where: { ownerId: session.user.id } });
    if (count >= 100) throw new ApiError(429, "limit_reached", "Board limit reached (100).");
    const state = parsed.data.state ? normalizeBoardState(parsed.data.state) : emptyBoardState();
    const id = randomBytes(9).toString("base64url");
    const board = await db.board.create({
      data: {
        id,
        name: parsed.data.name,
        ownerId: session.user.id,
        stateCipher: encryptJson(state),
      },
    });
    await audit("board.create", `Board created (${id})`, { userId: session.user.id, ip: clientIp(request) });
    return Response.json(
      { board: { id: board.id, name: board.name, role: "owner", state } },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
