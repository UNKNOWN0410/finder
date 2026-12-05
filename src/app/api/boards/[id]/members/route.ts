import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { getBoardAccess } from "@/lib/boards";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { boardShareSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    const { id } = await params;
    const access = await getBoardAccess(id, session.user.id);
    const members = await db.boardMember.findMany({
      where: { boardId: id },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
    return Response.json(
      {
        ownerId: access.ownerId,
        role: access.role,
        members: members.map((member) => ({
          userId: member.user.id,
          email: member.user.email,
          name: member.user.name,
          role: member.role,
        })),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}

/** Only the owner can add or change roles; editors can edit content, not access. */
export async function POST(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const access = await getBoardAccess(id, session.user.id);
    if (access.role !== "owner") throw new ApiError(403, "forbidden", "Only the owner can share this board.");
    const parsed = boardShareSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Provide an email and viewer/editor role.");
    const user = await db.user.findUnique({ where: { email: parsed.data.email } });
    if (!user) throw new ApiError(404, "no_such_user", "That account has not signed in to Finder yet.");
    if (user.id === session.user.id) throw new ApiError(400, "self_share", "You already own this board.");
    const member = await db.boardMember.upsert({
      where: { boardId_userId: { boardId: id, userId: user.id } },
      create: { boardId: id, userId: user.id, role: parsed.data.role },
      update: { role: parsed.data.role },
    });
    await audit("board.share", `Board ${id} shared as ${parsed.data.role}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json(
      { member: { userId: user.id, email: user.email, name: user.name, role: member.role } },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const access = await getBoardAccess(id, session.user.id);
    if (access.role !== "owner") throw new ApiError(403, "forbidden", "Only the owner can remove members.");
    const memberId = new URL(request.url).searchParams.get("userId") ?? "";
    if (!memberId) throw new ApiError(400, "invalid_request", "userId query parameter is required.");
    await db.boardMember.deleteMany({ where: { boardId: id, userId: memberId } });
    await audit("board.unshare", `Member removed from board ${id}`, { userId: session.user.id, ip: clientIp(request) });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
