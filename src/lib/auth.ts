import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import net from "node:net";
import { db } from "./db";

export const SESSION_COOKIE = "finder_session";
export const CSRF_COOKIE = "finder_csrf";
export const OAUTH_STATE_COOKIE = "finder_oauth_state";
const SESSION_DAYS = 7;

export interface SessionInfo {
  sessionId: string;
  csrfToken: string;
  expiresAt: Date;
  user: { id: string; email: string; name: string | null; avatarUrl: string | null };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export async function getSession(): Promise<SessionInfo | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const session = await db.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    return {
      sessionId: session.id,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        avatarUrl: session.user.avatarUrl,
      },
    };
  } catch {
    return null;
  }
}

export async function createSession(userId: string): Promise<{ token: string; csrfToken: string }> {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({
    data: {
      tokenHash: hashToken(token),
      csrfToken,
      userId,
      expiresAt,
    },
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, cookieOptions(SESSION_DAYS * 86_400));
  store.set(CSRF_COOKIE, csrfToken, { ...cookieOptions(SESSION_DAYS * 86_400), httpOnly: false });
  return { token, csrfToken };
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }
  store.delete(SESSION_COOKIE);
  store.delete(CSRF_COOKIE);
}

export function requireCsrf(request: Request, session: SessionInfo): void {
  const header = request.headers.get("x-csrf-token") ?? "";
  const expected = session.csrfToken;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AuthError(403, "csrf_failed", "Missing or invalid CSRF token");
  }
  const origin = request.headers.get("origin");
  if (origin) {
    const appUrl = process.env.APP_URL?.replace(/\/$/, "");
    if (appUrl && origin !== appUrl) {
      throw new AuthError(403, "origin_failed", "Cross-origin state change rejected");
    }
  }
}

export class AuthError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function requireSession(): Promise<SessionInfo> {
  const session = await getSession();
  if (!session) throw new AuthError(401, "unauthenticated", "Sign in required");
  return session;
}

export function demoAuthEnabled(): boolean {
  return process.env.ALLOW_DEMO_AUTH === "true" && process.env.NODE_ENV !== "production";
}

export function githubOAuthConfigured(): boolean {
  return Boolean(process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim());
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const candidate = forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "";
  return net.isIP(candidate) ? candidate : "0.0.0.0";
}

export async function anonymousSubject(request: Request): Promise<string> {
  return `ip:${createHash("sha256").update(clientIp(request)).digest("hex").slice(0, 24)}`;
}

export const OAUTH_STATE_TTL_MS = 10 * 60_000;
