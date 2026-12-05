import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/auth";
import { ApiError, jsonError } from "@/lib/errors";
import { consumeExtensionToken } from "@/lib/extension";
import { consumeRateLimit } from "@/lib/rate-limit";
import { extensionItemSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Board writes from the MV3 extension. Auth is a Bearer single-use token, not a
 * cookie, so a malicious page cannot ride the user's session. The Origin header
 * is recorded for the audit trail; token binding is the actual control.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const ip = clientIp(request);
    const limit = await consumeRateLimit(`extension:items:${ip}`, 30, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Too many extension writes.");
    const header = request.headers.get("authorization") ?? "";
    const match = /^Bearer (fx_[A-Za-z0-9_-]{20,})$/.exec(header);
    if (!match) throw new ApiError(401, "invalid_token", "Provide a Bearer extension token.");
    const parsed = extensionItemSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Provide a valid page url and title.");
    const origin = request.headers.get("origin") ?? "unknown";
    const result = await consumeExtensionToken(match[1], parsed.data);
    await audit("extension.item", `Extension added ${parsed.data.url} (origin ${origin.slice(0, 120)})`, { ip });
    return Response.json({ ok: true, ...result }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
