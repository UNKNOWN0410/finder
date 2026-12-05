import { WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { parseFinnhubTrades, streamTrades } from "@/lib/stocks-stream";

const servers: WebSocketServer[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          for (const client of server.clients) client.terminate();
        }),
    ),
  );
});

describe("Finnhub trade parsing", () => {
  it("accepts valid ticks for requested symbols only", () => {
    const ticks = parseFinnhubTrades(
      JSON.stringify({
        type: "trade",
        data: [
          { s: "AAPL", p: 190.12, t: 1_700_000_000_000, v: 12 },
          { s: "MSFT", p: 410.5, t: 1_700_000_001_000 },
          { s: "AAPL", p: 0, t: 1_700_000_002_000 },
        ],
      }),
      ["AAPL"],
    );
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toEqual({
      symbol: "AAPL",
      price: 190.12,
      timestamp: new Date(1_700_000_000_000).toISOString(),
      volume: 12,
    });
  });

  it("ignores malformed frames and non-trade messages", () => {
    expect(parseFinnhubTrades("not json")).toEqual([]);
    expect(parseFinnhubTrades(JSON.stringify({ type: "ping" }))).toEqual([]);
    expect(parseFinnhubTrades(JSON.stringify({ type: "trade", data: [{ s: "AAPL", p: "190" }] }))).toEqual([]);
  });
});

describe("Finnhub WebSocket adapter", () => {
  it("subscribes and collects ticks from a real WebSocket server", async () => {
    const received: string[] = [];
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    servers.push(server);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    server.on("connection", (socket) => {
      socket.on("message", (data) => {
        received.push(data.toString());
        if (received.length >= 1) {
          socket.send(
            JSON.stringify({
              type: "trade",
              data: [
                { s: "AAPL", p: 191.25, t: 1_700_000_003_000, v: 7 },
                { s: "ZZZZ", p: 1, t: 1_700_000_003_000 },
              ],
            }),
          );
        }
      });
    });

    const ticks = await streamTrades(["AAPL"], {
      url: `ws://127.0.0.1:${port}`,
      durationMs: 1_500,
    });

    expect(received[0]).toContain('"type":"subscribe"');
    expect(received[0]).toContain('"symbol":"AAPL"');
    expect(ticks.map((tick) => tick.symbol)).toEqual(["AAPL"]);
    expect(ticks[0].price).toBe(191.25);
  });

  it("resolves promptly with no key and no URL", async () => {
    const previous = process.env.FINNHUB_API_KEY;
    delete process.env.FINNHUB_API_KEY;
    expect(await streamTrades(["AAPL"], { durationMs: 500 })).toEqual([]);
    if (previous !== undefined) process.env.FINNHUB_API_KEY = previous;
  });
});
