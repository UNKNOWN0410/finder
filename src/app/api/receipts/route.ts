import type { NextRequest } from "next/server";
import type { SearchResponse } from "@/lib/types";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { issueReceipt } from "@/lib/receipts";
import { consumeRateLimit } from "@/lib/rate-limit";
import { receiptCreateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    const limit = Number(new URL(request.url).searchParams.get("limit") ?? "25");
    const take = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 100) : 25;
    const receipts = await db.receipt.findMany({
      where: { userId: session.user.id },
      orderBy: { seq: "desc" },
      take,
    });
    return Response.json(
      {
        receipts: receipts.map((r) => ({
          id: r.id,
          seq: r.seq,
          query: r.query,
          hash: r.hash,
          prevHash: r.prevHash,
          keyFingerprint: r.keyFingerprint,
          createdAt: r.createdAt.toISOString(),
        })),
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
    const limit = await consumeRateLimit(`receipts:${session.user.id}`, 30, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Slow down before issuing more receipts.");

    const parsed = receiptCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Provide a valid searchId.");

    const snapshot = await db.searchSnapshot.findFirst({
      where: { id: parsed.data.searchId, userId: session.user.id },
    });
    if (!snapshot) throw new ApiError(404, "not_found", "No stored search matches that id for this account.");
    if (snapshot.expiresAt.getTime() <= Date.now()) {
      throw new ApiError(410, "expired", "That search snapshot has expired; run the search again to get a receipt.");
    }

    let response: SearchResponse;
    try {
      response = JSON.parse(snapshot.payload) as SearchResponse;
    } catch {
      throw new ApiError(500, "corrupt_snapshot", "The stored search could not be read.");
    }

    const receipt = await issueReceipt(session.user, response);
    await audit("receipt.issue", `Receipt #${receipt.seq} issued for search ${snapshot.id}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json(
      { receipt, publicKey: "/api/receipts/pubkey", verify: "/verify" },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
