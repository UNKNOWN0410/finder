/**
 * Apply append-only triggers to the audit log. Safe to re-run.
 * Called by `npm run db:push` and `npm run db:seed`.
 */
import fs from "node:fs";
import path from "node:path";

function loadEnv(): void {
  const file = path.join(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = rawValue.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
}

loadEnv();

async function main(): Promise<void> {
  const { db } = await import("../src/lib/db");
  const { applyAuditTriggers } = await import("../src/lib/audit-triggers");
  await applyAuditTriggers(db);
  console.log("Audit log triggers applied (append-only).");
  await db.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
});
