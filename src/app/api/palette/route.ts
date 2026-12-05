import type { NextRequest } from "next/server";
import { clientIp, getSession } from "@/lib/auth";
import { ApiError, jsonError } from "@/lib/errors";
import { safeFetch, SafeFetchError } from "@/lib/fetch/safe-fetch";
import { extractPalette, paletteLuminance, readableTextOn } from "@/lib/palette";
import { consumeRateLimit } from "@/lib/rate-limit";
import { paletteSchema } from "@/lib/validation";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

/**
 * Design lens: fetch an image through the SSRF-safe fetcher, downscale it in
 * memory with sharp, and return a deterministic palette. The image itself is
 * never written to disk or proxied back to the client.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await getSession();
    const subject = session ? `user:${session.user.id}` : `ip:${clientIp(request)}`;
    const limit = await consumeRateLimit(`palette:${subject}`, 12, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Too many palette extractions.");

    const parsed = paletteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Provide an image URL.");
    let body: Buffer;
    let contentType: string;
    try {
      const response = await safeFetch(parsed.data.url, {
        allowedContentTypes: IMAGE_TYPES,
        maxBytes: 8 * 1024 * 1024,
        timeoutMs: 8000,
        onEvent: (event) =>
          audit(event.allowed ? "fetch.allowed" : "fetch.blocked", `${event.url} — ${event.reason ?? event.phase}`, {
            userId: session?.user.id,
            ip: clientIp(request),
          }),
      });
      body = response.body;
      contentType = response.contentType;
    } catch (error) {
      if (error instanceof SafeFetchError) {
        throw new ApiError(error.code === "CONTENT_TYPE" ? 415 : 400, "fetch_blocked", error.message);
      }
      throw error;
    }

    const sharp = (await import("sharp")).default;
    const { data, info } = await sharp(body, { limitInputPixels: 40_000_000 })
      .resize(96, 96, { fit: "inside", withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const colors = extractPalette(data, info.channels, 6).map((color) => ({
      ...color,
      luminance: paletteLuminance(color),
      textOn: readableTextOn(color.hex),
    }));
    return Response.json(
      {
        source: parsed.data.url,
        contentType,
        sampled: `${info.width}×${info.height}`,
        palette: colors,
        note: "Colours are quantised from a downscaled copy. Contrast is checked against WCAG maths, not a full accessibility audit.",
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
