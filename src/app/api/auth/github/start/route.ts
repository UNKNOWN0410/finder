import { NextResponse, type NextRequest } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { clientIp, githubOAuthConfigured, OAUTH_STATE_COOKIE, OAUTH_STATE_TTL_MS } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest): Promise<Response> {
  const appUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  if (!githubOAuthConfigured()) {
    return NextResponse.redirect(`${appUrl}/login?error=oauth_not_configured`);
  }
  const state = randomBytes(32).toString("base64url");
  await db.oAuthState.create({
    data: {
      stateHash: createHash("sha256").update(state).digest("hex"),
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
    },
  });
  await db.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });

  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID!.trim());
  url.searchParams.set("redirect_uri", `${appUrl}/api/auth/github/callback`);
  url.searchParams.set("scope", "read:user user:email");
  url.searchParams.set("state", state);
  url.searchParams.set("allow_signup", "true");

  const response = NextResponse.redirect(url.toString());
  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: OAUTH_STATE_TTL_MS / 1000,
  });
  return response;
}

void audit;
void clientIp;
