import type { NextRequest } from "next/server";
import { runSearch, type SearchEvent } from "@/lib/pipeline";
import { searchSchema } from "@/lib/validation";
import { getSearchProvider } from "@/lib/search/provider";
import { PrismaCache } from "@/lib/cache-prisma";
import { SafePageLoader } from "@/lib/fetch/page-loader";
import { anonymousSubject, clientIp, getSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkAndIncrementUsage, consumeRateLimit } from "@/lib/rate-limit";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  const ip = clientIp(request);
  const limit = await consumeRateLimit(`search:ip:${ip}`, Number(process.env.RATE_LIMIT_PER_MINUTE ?? 30) || 30, 60);
  if (!limit.allowed) {
    await audit("rate.limit", "Search rate limit hit", { ip });
    return Response.json(
      { error: { code: "rate_limited", message: "Too many searches. Try again shortly." } },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds), "cache-control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: { code: "invalid_json", message: "Request body must be JSON" } }, { status: 400 });
  }

  const parsed = searchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error: {
          code: "invalid_request",
          message: "Check the request fields.",
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  const session = await getSession();
  const subject = session ? `user:${session.user.id}` : await anonymousSubject(request);
  const usage = await checkAndIncrementUsage(subject, "searches");
  if (!usage.allowed) {
    await audit("rate.limit", "Daily search budget exhausted", { userId: session?.user.id, ip });
    return Response.json(
      { error: { code: "daily_budget", message: "Daily search budget exhausted. Try again tomorrow." } },
      { status: 429, headers: { "cache-control": "no-store" } },
    );
  }

  const provider = getSearchProvider();
  const cache = new PrismaCache();
  const demoMode = provider.name === "mock";
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const { response } = await runSearch(parsed.data, {
          provider,
          cache,
          demoMode,
          pageLoader: new SafePageLoader({
            cache,
            audit: (event) => {
              void audit(event.type, `${event.url} — ${event.detail}`, {
                userId: session?.user.id,
                ip,
              });
            },
          }),
          eventSink: (event: SearchEvent) => {
            if (event.type !== "done") send(event);
          },
        });

        let snapshotId: string | null = null;
        if (session) {
          try {
            await db.searchSnapshot.create({
              data: {
                id: response.id,
                userId: session.user.id,
                query: response.query,
                payload: JSON.stringify(response),
                expiresAt: new Date(Date.now() + 30 * 86_400_000),
              },
            });
            snapshotId = response.id;
          } catch {
            // Receipts will be unavailable for this search; the results still stand.
          }
          await audit("search.run", `Search completed: ${response.sources.length} sources, ${response.budget.pagesUsed} pages`, {
            userId: session.user.id,
            ip,
          });
        }
        send({ type: "done", response, snapshotId });
      } catch {
        send({
          type: "error",
          code: "search_failed",
          message: "Search failed. Check the server logs and try again.",
        });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

export async function GET(): Promise<Response> {
  return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Search uses POST (NDJSON stream)." } }), {
    status: 405,
    headers: { "content-type": "application/json", allow: "POST", "cache-control": "no-store" },
  });
}
