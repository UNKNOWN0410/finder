import { db } from "./db";

export interface Bucket {
  tokens: number;
  refilledAt: number;
}

export interface BucketResult {
  allowed: boolean;
  tokens: number;
  refilledAt: number;
  retryAfterSeconds: number;
}

/** Pure token-bucket step, unit-tested independently of SQLite. */
export function refillBucket(
  bucket: Bucket,
  capacity: number,
  windowSeconds: number,
  nowMs: number,
): BucketResult {
  const elapsed = Math.max(0, nowMs - bucket.refilledAt) / 1000;
  const rate = capacity / windowSeconds;
  const tokens = Math.min(capacity, bucket.tokens + elapsed * rate);
  if (tokens < 1) {
    return {
      allowed: false,
      tokens,
      refilledAt: nowMs,
      retryAfterSeconds: Math.max(1, Math.ceil((1 - tokens) / rate)),
    };
  }
  return {
    allowed: true,
    tokens: tokens - 1,
    refilledAt: nowMs,
    retryAfterSeconds: 0,
  };
}

export async function consumeRateLimit(
  key: string,
  capacity = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 30) || 30,
  windowSeconds = 60,
): Promise<BucketResult> {
  const now = Date.now();
  try {
    const existing = await db.rateLimit.findUnique({ where: { key } });
    const bucket: Bucket = existing
      ? { tokens: existing.tokens, refilledAt: existing.refilledAt.getTime() }
      : { tokens: capacity, refilledAt: now };
    const result = refillBucket(bucket, capacity, windowSeconds, now);
    await db.rateLimit.upsert({
      where: { key },
      create: { key, tokens: result.tokens, refilledAt: new Date(result.refilledAt) },
      update: { tokens: result.tokens, refilledAt: new Date(result.refilledAt) },
    });
    return result;
  } catch {
    // Fail closed for expensive endpoints: without a limit store, do not spend budget.
    return { allowed: false, tokens: 0, refilledAt: now, retryAfterSeconds: 30 };
  }
}

export type UsageField = "searches" | "fetches" | "summaries";

export async function checkAndIncrementUsage(
  subject: string,
  field: UsageField,
  dailyLimit = Number(process.env.RATE_LIMIT_PER_DAY ?? 600) || 600,
): Promise<{ allowed: boolean; used: number }> {
  const day = new Date().toISOString().slice(0, 10);
  try {
    const existing = await db.usage.findUnique({ where: { subject_day: { subject, day } } });
    const used = existing?.[field] ?? 0;
    if (used >= dailyLimit) {
      return { allowed: false, used };
    }
    await db.usage.upsert({
      where: { subject_day: { subject, day } },
      create: { subject, day, [field]: 1 },
      update: { [field]: { increment: 1 } },
    });
    return { allowed: true, used: used + 1 };
  } catch {
    return { allowed: false, used: dailyLimit };
  }
}
