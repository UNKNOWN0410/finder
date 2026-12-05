import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, createSession, demoAuthEnabled, getSession } from "@/lib/auth";
import { jsonError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validation";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await getSession();
  return Response.json(
    {
      user: session?.user ?? null,
      csrfToken: session?.csrfToken ?? null,
      demoAuthEnabled: demoAuthEnabled(),
      githubConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    if (!demoAuthEnabled()) {
      return Response.json(
        { error: { code: "demo_disabled", message: "Demo login is disabled. Configure GitHub OAuth." } },
        { status: 403, headers: { "cache-control": "no-store" } },
      );
    }
    const ip = clientIp(request);
    const limit = await consumeRateLimit(`auth:${ip}`, 10, 60);
    if (!limit.allowed) {
      await audit("rate.limit", "Login rate limit hit", { ip });
      return Response.json(
        { error: { code: "rate_limited", message: "Too many login attempts." } },
        { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } },
      );
    }
    const body = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: { code: "invalid_request", message: "Enter a valid email address." } },
        { status: 400 },
      );
    }
    const user = await db.user.upsert({
      where: { email: parsed.data.email },
      create: { email: parsed.data.email, name: parsed.data.name ?? null },
      update: { name: parsed.data.name ?? undefined },
    });
    await createSession(user.id);
    await audit("auth.login", `Development login for ${user.email}`, { userId: user.id, ip });
    return Response.json(
      { ok: true, user: { id: user.id, email: user.email, name: user.name } },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
