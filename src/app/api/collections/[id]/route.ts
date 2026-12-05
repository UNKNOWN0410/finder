import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { decryptString, encryptString } from "@/lib/crypto";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { collectionCreateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function ownedCollection(id: string, userId: string) {
  const row = await db.collection.findFirst({ where: { id, userId } });
  if (!row) throw new ApiError(404, "not_found", "Collection not found.");
  return row;
}

export async function PATCH(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    await ownedCollection(id, session.user.id);
    const parsed = collectionCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Collection needs a name (max 120 chars).");
    const row = await db.collection.update({
      where: { id },
      data: { nameCipher: encryptString(parsed.data.name) },
    });
    await audit("collection.update", `Collection renamed (${id})`, { userId: session.user.id, ip: clientIp(request) });
    return Response.json({ collection: { id: row.id, name: parsed.data.name } }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const row = await ownedCollection(id, session.user.id);
    await db.collection.delete({ where: { id: row.id } });
    await audit("collection.delete", `Collection deleted (${id})`, { userId: session.user.id, ip: clientIp(request) });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    const { id } = await params;
    const row = await db.collection.findFirst({
      where: { id, userId: session.user.id },
      include: { items: { orderBy: { createdAt: "desc" } } },
    });
    if (!row) throw new ApiError(404, "not_found", "Collection not found.");
    return Response.json(
      {
        collection: {
          id: row.id,
          name: decryptString(row.nameCipher),
          items: row.items.map((item) => ({
            id: item.id,
            url: item.url,
            title: item.title,
            lens: item.lens,
            trustScore: item.trustScore,
            publishedAt: item.publishedAt?.toISOString() ?? null,
            createdAt: item.createdAt.toISOString(),
          })),
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
