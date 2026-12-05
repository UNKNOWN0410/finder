import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { applyAuditTriggers, dropAuditTriggers } from "@/lib/audit-triggers";

const MARKER = `audit-trigger-test-${Date.now()}`;

async function cleanup(): Promise<void> {
  // Triggers block even test cleanup, so remove them first and restore after.
  await dropAuditTriggers(db);
  await db.auditEvent.deleteMany({ where: { detail: MARKER } });
  await applyAuditTriggers(db);
}

beforeAll(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

describe("append-only audit log", () => {
  it("allows inserts", async () => {
    const event = await db.auditEvent.create({ data: { type: "fetch.allowed", detail: MARKER } });
    expect(event.id).toBeTruthy();
  });

  it("rejects UPDATE at the database layer", async () => {
    await expect(
      db.$executeRawUnsafe(`UPDATE "AuditEvent" SET detail = 'tampered' WHERE detail = '${MARKER}'`),
    ).rejects.toThrow(/append-only/i);
  });

  it("rejects DELETE at the database layer", async () => {
    await expect(
      db.$executeRawUnsafe(`DELETE FROM "AuditEvent" WHERE detail = '${MARKER}'`),
    ).rejects.toThrow(/append-only/i);
  });

  it("application audit() helper still writes and redacts", async () => {
    const { audit } = await import("@/lib/audit");
    await audit("auth.failure", `${MARKER} token=secret-value https://example.com/path?q=secret`);
    const row = await db.auditEvent.findFirst({ where: { detail: { contains: MARKER } }, orderBy: { createdAt: "desc" } });
    expect(row?.detail).not.toContain("secret-value");
    expect(row?.detail).not.toContain("?q=secret");
  });
});
