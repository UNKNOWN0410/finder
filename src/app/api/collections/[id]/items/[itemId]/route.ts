import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string; itemId: string }>;
}

export async function DELETE(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id, itemId } = await params;
    const collection = await db.collection.findFirst({ where: { id, userId: session.user.id } });
    if (!collection) throw new ApiError(404, "not_found", "Collection not found.");
    const deleted = await db.collectionItem.deleteMany({ where: { id: itemId, collectionId: id } });
    if (deleted.count === 0) throw new ApiError(404, "not_found", "Item not found.");
    await audit("collection.item.remove", `Item removed from collection ${id}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
