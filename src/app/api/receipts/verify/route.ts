import { receiptKeyFingerprint, RECEIPT_DISCLAIMER, verifyReceipt, verifyReceiptChain } from "@/lib/receipts";
import { jsonError } from "@/lib/errors";
import { ApiError } from "@/lib/errors";
import { receiptVerifySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public verification endpoint. Takes exported receipt(s) and checks:
 * payload canonical form, sha256 hash, Ed25519 signature, instance key
 * fingerprint, sequence continuity and hash-chain linkage.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const parsed = receiptVerifySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Provide 1–50 exported receipts.");
    const records = [...parsed.data.receipts].sort((a, b) => a.seq - b.seq);
    const individual = records.map((record) => {
      const result = verifyReceipt(record);
      return {
        seq: record.seq,
        hash: record.hash,
        valid: result.valid,
        reasons: result.reasons,
        query: result.payload?.search.query ?? null,
        issuedAt: result.payload?.issuedAt ?? null,
        sources: result.payload?.sources.length ?? null,
      };
    });
    const chain = verifyReceiptChain(records);
    return Response.json(
      {
        valid: chain.valid,
        chainReasons: chain.reasons,
        receipts: individual,
        keyFingerprint: receiptKeyFingerprint(),
        disclaimer: RECEIPT_DISCLAIMER,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
