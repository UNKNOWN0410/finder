import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { decryptJson, decryptString, encryptString } from "@/lib/crypto";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { collectionCreateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface CollectionSummary {
  id: string;
  name: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().toLowerCase();
    const rows = await db.collection.findMany({
      where: { userId: session.user.id },
      include: { items: { orderBy: { createdAt: "desc" } } },
      orderBy: { updatedAt: "desc" },
    });
    const collections = rows
      .map((row) => {
        const name = decryptString(row.nameCipher);
        const items = row.items.map((item) => {
          let payload: Record<string, unknown> = {};
          try {
            payload = decryptJson<Record<string, unknown>>(item.payloadCipher);
          } catch {
            // A tampered/rotated key row stays visible by URL/title only.
          }
          return {
            id: item.id,
            url: item.url,
            title: item.title,
            lens: item.lens,
            trustScore: item.trustScore,
            publishedAt: item.publishedAt?.toISOString() ?? null,
            payload,
            createdAt: item.createdAt.toISOString(),
          };
        });
        return {
          id: row.id,
          name,
          itemCount: items.length,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          items,
        };
      })
      .filter((collection) => {
        if (!q) return true;
        if (collection.name.toLowerCase().includes(q)) return true;
        return collection.items.some(
          (item) => item.title.toLowerCase().includes(q) || item.url.toLowerCase().includes(q) || item.lens.includes(q),
        );
      });
    return Response.json({ collections }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const limit = await consumeRateLimit(`collections:${session.user.id}`, 60, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Too many collection changes.");
    const parsed = collectionCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Collection needs a name (max 120 chars).");
    const count = await db.collection.count({ where: { userId: session.user.id } });
    if (count >= 200) throw new ApiError(429, "limit_reached", "Collection limit reached (200).");
    const row = await db.collection.create({
      data: { userId: session.user.id, nameCipher: encryptString(parsed.data.name) },
    });
    await audit("collection.create", `Collection created (${row.id})`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    const summary: CollectionSummary = {
      id: row.id,
      name: parsed.data.name,
      itemCount: 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    return Response.json({ collection: summary }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
