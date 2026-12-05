import { getReceiptPublicKeyPem, receiptKeyFingerprint, RECEIPT_DISCLAIMER } from "@/lib/receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public half of the receipt signing key so anyone can verify exports offline. */
export async function GET(): Promise<Response> {
  return Response.json(
    {
      algorithm: "Ed25519",
      publicKeyPem: getReceiptPublicKeyPem(),
      fingerprint: receiptKeyFingerprint(),
      disclaimer: RECEIPT_DISCLAIMER,
    },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
