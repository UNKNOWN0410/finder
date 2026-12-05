import type { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    const { id } = await params;
    const row = await db.receipt.findFirst({ where: { id, userId: session.user.id } });
    if (!row) throw new ApiError(404, "not_found", "Receipt not found.");
    return Response.json(
      {
        receipt: {
          id: row.id,
          seq: row.seq,
          query: row.query,
          payload: row.payload,
          signature: row.signature,
          hash: row.hash,
          prevHash: row.prevHash,
          keyFingerprint: row.keyFingerprint,
          createdAt: row.createdAt.toISOString(),
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
