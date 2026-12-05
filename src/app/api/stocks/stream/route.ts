import type { NextRequest } from "next/server";
import type { StockQuote } from "@/lib/stocks";
import { NOT_FINANCIAL_ADVICE, fetchQuote } from "@/lib/stocks";
import { streamTrades, type TradeTick } from "@/lib/stocks-stream";
import { clientIp, getSession } from "@/lib/auth";
import { ApiError, jsonError } from "@/lib/errors";
import { consumeRateLimit } from "@/lib/rate-limit";
import { stockSymbolSchema } from "@/lib/validation";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const symbolsSchema = z.array(stockSymbolSchema).min(1).max(8);

const TRADES_NOTE =
  "Trade ticks come from the provider's WebSocket feed and may be delayed by plan. Informational only, never financial advice.";

/**
 * Server-sent quote ticks. Transport note: SSE is used because the Next App
 * Router has no WebSocket server; the payload is identical to a WS tick, and
 * the Finnhub WS adapter can replace this stream without touching the UI.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const session = await getSession();
  const subject = session ? `user:${session.user.id}` : `ip:${clientIp(request)}`;
  const limit = await consumeRateLimit(`stocks:${subject}`, 20, 60);
  if (!limit.allowed) return jsonError(new ApiError(429, "rate_limited", "Too many quote streams."));

  const raw = (new URL(request.url).searchParams.get("symbols") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const parsed = symbolsSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: { code: "invalid_symbols", message: "Provide 1–8 ticker symbols, e.g. ?symbols=AAPL,MSFT" } },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  const encoder = new TextEncoder();
  const symbols = parsed.data;
  const websocketEnabled = process.env.FINNHUB_WS === "true" && Boolean(process.env.FINNHUB_API_KEY?.trim());
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let ticks = 0;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      request.signal.addEventListener("abort", close);
      send("meta", {
        delayed: true,
        notFinancialAdvice: NOT_FINANCIAL_ADVICE,
        symbols,
        transport: websocketEnabled ? "finnhub-websocket+trade-context" : "rest-poll",
      });

      while (!closed && ticks < 60) {
        const tradesPromise: Promise<TradeTick[]> = websocketEnabled
          ? streamTrades(symbols, { durationMs: 3_500, signal: request.signal })
          : Promise.resolve([]);
        const quotes: StockQuote[] = [];
        for (const symbol of symbols) {
          try {
            quotes.push(await fetchQuote(symbol));
          } catch {
            // Skip a failed symbol rather than killing the stream.
          }
        }
        const trades = await tradesPromise;
        if (closed) break;
        if (trades.length) {
          send("trades", {
            trades: trades.slice(-40),
            delayed: true,
            note: TRADES_NOTE,
            notFinancialAdvice: NOT_FINANCIAL_ADVICE,
          });
        }
        if (quotes.length) send("quotes", { quotes, tick: ticks, notFinancialAdvice: NOT_FINANCIAL_ADVICE });
        ticks += 1;
        if (ticks >= 60) break;
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      send("end", { ticks });
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
