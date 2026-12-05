import type { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    const url = new URL(request.url);
    const type = url.searchParams.get("type")?.slice(0, 40) ?? null;
    const takeRaw = Number(url.searchParams.get("limit") ?? "100");
    const take = Number.isFinite(takeRaw) ? Math.min(Math.max(Math.trunc(takeRaw), 1), 200) : 100;

    const where = { userId: session.user.id, ...(type ? { type } : {}) };
    const [events, total, byType] = await Promise.all([
      db.auditEvent.findMany({ where, orderBy: { createdAt: "desc" }, take }),
      db.auditEvent.count({ where: { userId: session.user.id } }),
      db.auditEvent.groupBy({ by: ["type"], where: { userId: session.user.id }, _count: { _all: true } }),
    ]);

    return Response.json(
      {
        total,
        byType: byType.map((row) => ({ type: row.type, count: row._count._all })),
        events: events.map((event) => ({
          id: event.id,
          type: event.type,
          detail: event.detail,
          ip: event.ip,
          createdAt: event.createdAt.toISOString(),
        })),
        note:
          "Audit rows are append-only at the database level (UPDATE/DELETE triggers abort). Treat this as an operational trail, not tamper-proof storage: a database admin can still drop triggers or restore older files.",
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
