import type { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { clientIp, requireCsrf, requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { MAX_UPLOAD_BYTES, scanUpload } from "@/lib/files/scan";
import { consumeRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Recent uploads for the signed-in user (metadata only; file bytes stay quarantined). */
export async function GET(): Promise<Response> {
  try {
    const session = await requireSession();
    const rows = await db.fileScan.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return Response.json(
      {
        files: rows.map((row) => ({
          id: row.id,
          name: row.name,
          size: row.size,
          magic: row.magic,
          verdict: row.verdict,
          detail: row.detail,
          sha256: row.sha256,
          createdAt: row.createdAt.toISOString(),
        })),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}

/** Upload → magic-byte check → hash reputation → quarantine. Nothing is opened. */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const session = await requireSession();
    requireCsrf(request, session);
    const limit = await consumeRateLimit(`files:${session.user.id}`, 20, 60);
    if (!limit.allowed) throw new ApiError(429, "rate_limited", "Too many uploads.");

    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
      throw new ApiError(413, "too_large", `Uploads are capped at ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "no_file", "Attach a file in the 'file' field.");
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ApiError(413, "too_large", `Uploads are capped at ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await scanUpload(buffer, file.name || "upload.bin", session.user.id);
    await audit("file.scan", `Upload ${result.sha256.slice(0, 12)}… → ${result.verdict}`, {
      userId: session.user.id,
      ip: clientIp(request),
    });
    return Response.json(
      {
        file: { ...result, quarantinePath: undefined },
        note:
          result.verdict === "unscanned"
            ? "Quarantined. No scanner has run and Finder will not open it. PDF text extraction is a separate, explicit step."
            : "Quarantined. Do not open this file outside a sandbox.",
      },
      { status: 201, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
