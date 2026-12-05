import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { encryptJson } from "@/lib/crypto";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { collectionItemSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const { id } = await params;
    const collection = await db.collection.findFirst({ where: { id, userId: session.user.id } });
    if (!collection) throw new ApiError(404, "not_found", "Collection not found.");

    const parsed = collectionItemSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Item needs url, title, lens and trustScore.");

    const existing = await db.collectionItem.findFirst({ where: { collectionId: id, url: parsed.data.url } });
    if (existing) {
      return Response.json({ item: { id: existing.id }, duplicate: true }, { headers: { "cache-control": "no-store" } });
    }
    const count = await db.collectionItem.count({ where: { collectionId: id } });
    if (count >= 2000) throw new ApiError(429, "limit_reached", "This collection is full (2000 items).");

    const item = await db.collectionItem.create({
      data: {
        collectionId: id,
        url: parsed.data.url,
        title: parsed.data.title,
        lens: parsed.data.lens,
        trustScore: parsed.data.trustScore,
        publishedAt: parsed.data.publishedAt ? new Date(parsed.data.publishedAt) : null,
        payloadCipher: encryptJson(parsed.data.payload ?? {}),
      },
    });
    await db.collection.update({ where: { id }, data: { updatedAt: new Date() } });
    await audit("collection.item.add", `Item added to collection ${id}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json(
      { item: { id: item.id, url: item.url, title: item.title } },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
