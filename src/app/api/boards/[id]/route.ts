import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { getBoardAccess, normalizeBoardState, writeBoardState } from "@/lib/boards";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { boardCreateSchema, boardStateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    const { id } = await params;
    const board = await getBoardAccess(id, session.user.id);
    return Response.json({ board }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

/** Viewers are read-only: only owner/editor may write state or rename. */
export async function PATCH(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const access = await getBoardAccess(id, session.user.id);
    if (access.role === "viewer") throw new ApiError(403, "forbidden", "Viewers cannot edit this board.");

    const body = await request.json().catch(() => null);
    const stateParsed = boardStateSchema.safeParse(body);
    if (stateParsed.success) {
      const state = normalizeBoardState(stateParsed.data.state);
      await writeBoardState(id, state);
      return Response.json({ board: { id, role: access.role, state } }, { headers: { "cache-control": "no-store" } });
    }
    const renameParsed = boardCreateSchema.safeParse(body);
    if (renameParsed.success) {
      const board = await db.board.update({ where: { id }, data: { name: renameParsed.data.name } });
      return Response.json(
        { board: { id, name: board.name, role: access.role } },
        { headers: { "cache-control": "no-store" } },
      );
    }
    throw new ApiError(400, "invalid_request", "Send {state} to save the graph or {name} to rename.");
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const board = await db.board.findUnique({ where: { id } });
    if (!board) throw new ApiError(404, "not_found", "Board not found.");
    if (board.ownerId !== session.user.id) throw new ApiError(403, "forbidden", "Only the owner can delete a board.");
    await db.board.delete({ where: { id } });
    await audit("board.delete", `Board deleted (${id})`, { userId: session.user.id, ip: clientIp(request) });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
