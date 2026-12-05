import type { PrismaClient } from "@prisma/client";

/**
 * SQLite triggers that make the audit log append-only at the database layer.
 * Application code already only inserts, but a compromised route or an SQL
 * injection should not be able to rewrite history.
 *
 * Limitation: a database administrator can drop the triggers. This raises the
 * cost of tampering; it is not cryptographic immutability.
 */
export const AUDIT_TRIGGER_SQL = [
  `CREATE TRIGGER IF NOT EXISTS audit_events_no_update
   BEFORE UPDATE ON "AuditEvent"
   BEGIN
     SELECT RAISE(ABORT, 'audit log is append-only');
   END`,
  `CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
   BEFORE DELETE ON "AuditEvent"
   BEGIN
     SELECT RAISE(ABORT, 'audit log is append-only');
   END`,
];

export async function applyAuditTriggers(db: PrismaClient): Promise<void> {
  for (const statement of AUDIT_TRIGGER_SQL) {
    await db.$executeRawUnsafe(statement);
  }
}

/** Test/development helper. Never call this from a request path. */
export async function dropAuditTriggers(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS audit_events_no_update`);
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS audit_events_no_delete`);
}
