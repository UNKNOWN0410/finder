import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  clientIp,
  createSession,
  githubOAuthConfigured,
  OAUTH_STATE_COOKIE,
} from "@/lib/auth";
import { safeFetchJson } from "@/lib/fetch/safe-fetch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface GitHubTokenResponse {
  access_token?: string;
  error?: string;
}

interface GitHubUser {
  id: number;
  login: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

export async function GET(request: NextRequest): Promise<Response> {
  const appUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const fail = (code: string) => NextResponse.redirect(`${appUrl}/login?error=${code}`);

  if (!githubOAuthConfigured()) return fail("oauth_not_configured");

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!code || !state || !cookieState || state !== cookieState) return fail("state_mismatch");

  const stateHash = createHash("sha256").update(state).digest("hex");
  const stored = await db.oAuthState.findUnique({ where: { stateHash } });
  if (!stored || stored.expiresAt.getTime() <= Date.now()) return fail("state_expired");
  await db.oAuthState.delete({ where: { stateHash } }).catch(() => undefined);

  try {
    const tokenResponse = await safeFetchJson<GitHubTokenResponse>(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: process.env.GITHUB_CLIENT_ID!.trim(),
          client_secret: process.env.GITHUB_CLIENT_SECRET!.trim(),
          code,
          redirect_uri: `${appUrl}/api/auth/github/callback`,
        }).toString(),
        timeoutMs: 10_000,
        maxBytes: 64 * 1024,
      },
    );
    const accessToken = tokenResponse.data.access_token;
    if (!accessToken) return fail("token_exchange_failed");

    const userResponse = await safeFetchJson<GitHubUser>("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/vnd.github+json",
        "user-agent": "Finder/1.0",
      },
      timeoutMs: 10_000,
      maxBytes: 512 * 1024,
    });

    let email = userResponse.data.email;
    if (!email) {
      const emails = await safeFetchJson<GitHubEmail[]>("https://api.github.com/user/emails", {
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/vnd.github+json",
          "user-agent": "Finder/1.0",
        },
        timeoutMs: 10_000,
        maxBytes: 512 * 1024,
      });
      email =
        emails.data.find((e) => e.primary && e.verified)?.email ??
        emails.data.find((e) => e.verified)?.email ??
        null;
    }
    if (!email) return fail("no_verified_email");

    const user = await db.user.upsert({
      where: { email: email.toLowerCase() },
      create: {
        email: email.toLowerCase(),
        name: userResponse.data.name ?? userResponse.data.login,
        avatarUrl: userResponse.data.avatar_url ?? null,
      },
      update: {
        name: userResponse.data.name ?? userResponse.data.login,
        avatarUrl: userResponse.data.avatar_url ?? null,
      },
    });

    await createSession(user.id);
    await audit("auth.login", `GitHub OAuth login for ${user.email}`, {
      userId: user.id,
      ip: clientIp(request),
    });

    const response = NextResponse.redirect(`${appUrl}/`);
    response.cookies.delete(OAUTH_STATE_COOKIE);
    return response;
  } catch {
    await audit("auth.failure", "GitHub OAuth exchange failed", { ip: clientIp(request) });
    return fail("oauth_failed");
  }
}
