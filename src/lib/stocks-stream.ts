import WebSocket from "ws";

export interface TradeTick {
  symbol: string;
  price: number;
  timestamp: string;
  volume?: number;
}

interface FinnhubTradeMessage {
  type?: string;
  data?: Array<{ s?: string; p?: number; t?: number; v?: number }>;
}

/**
 * Parse a Finnhub trade frame. Only well-formed, positive prices for the
 * requested symbols are accepted; everything else is ignored rather than
 * guessed at.
 */
export function parseFinnhubTrades(raw: string, allowedSymbols?: string[]): TradeTick[] {
  let message: FinnhubTradeMessage;
  try {
    message = JSON.parse(raw) as FinnhubTradeMessage;
  } catch {
    return [];
  }
  if (message.type !== "trade" || !Array.isArray(message.data)) return [];
  const allowed = allowedSymbols ? new Set(allowedSymbols.map((symbol) => symbol.toUpperCase())) : null;
  const ticks: TradeTick[] = [];
  for (const trade of message.data) {
    if (typeof trade.s !== "string" || typeof trade.p !== "number" || !Number.isFinite(trade.p) || trade.p <= 0) continue;
    if (allowed && !allowed.has(trade.s.toUpperCase())) continue;
    const ms = typeof trade.t === "number" && trade.t > 0 ? trade.t : Date.now();
    ticks.push({
      symbol: trade.s.toUpperCase(),
      price: trade.p,
      timestamp: new Date(ms).toISOString(),
      ...(typeof trade.v === "number" && trade.v >= 0 ? { volume: trade.v } : {}),
    });
  }
  return ticks;
}

export interface StreamTradesOptions {
  durationMs?: number;
  url?: string;
  signal?: AbortSignal;
  onTick?: (tick: TradeTick) => void;
}

/**
 * Collect live trade ticks from Finnhub's WebSocket for a bounded window.
 *
 * This is deliberately short-lived: Finder's serverless/route-handler model has
 * no long-running WS server, so the SSE route re-opens a small window per tick
 * batch. Free plans may stream delayed data — callers must keep the delay label.
 */
export function streamTrades(symbols: string[], options: StreamTradesOptions = {}): Promise<TradeTick[]> {
  const key = process.env.FINNHUB_API_KEY?.trim();
  const url = options.url ?? (key ? `wss://ws.finnhub.io?token=${encodeURIComponent(key)}` : "");
  if (!url || !symbols.length) return Promise.resolve([]);

  const durationMs = Math.min(Math.max(options.durationMs ?? 4_000, 500), 15_000);
  const normalized = symbols.map((symbol) => symbol.toUpperCase()).slice(0, 8);
  const ticks: TradeTick[] = [];

  return new Promise((resolve) => {
    let settled = false;
    let socket: WebSocket | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", finish);
      try {
        socket?.close();
      } catch {
        // already closed
      }
      resolve(ticks);
    };
    const timer = setTimeout(finish, durationMs);
    options.signal?.addEventListener("abort", finish);

    try {
      socket = new WebSocket(url, { handshakeTimeout: Math.min(durationMs, 5_000) });
    } catch {
      finish();
      return;
    }

    socket.on("open", () => {
      for (const symbol of normalized) {
        try {
          socket?.send(JSON.stringify({ type: "subscribe", symbol }));
        } catch {
          // A failed subscription for one symbol must not drop the rest.
        }
      }
    });
    socket.on("message", (data) => {
      const text = typeof data === "string" ? data : data.toString();
      for (const tick of parseFinnhubTrades(text, normalized)) {
        ticks.push(tick);
        options.onTick?.(tick);
      }
    });
    socket.on("error", finish);
    socket.on("close", finish);
  });
}
