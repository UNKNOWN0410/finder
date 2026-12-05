import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, destroySession, getSession, requireCsrf } from "@/lib/auth";
import { jsonError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await getSession();
    if (!session) return Response.json({ ok: true });
    requireCsrf(request, session);
    await audit("auth.logout", `Logout for ${session.user.email}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    await destroySession();
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
