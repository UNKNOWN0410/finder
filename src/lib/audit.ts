import { db } from "./db";

export type AuditType =
  | "fetch.allowed"
  | "fetch.blocked"
  | "fetch.skipped"
  | "fetch.robots"
  | "file.scan"
  | "file.rejected"
  | "auth.login"
  | "auth.logout"
  | "auth.failure"
  | "receipt.issue"
  | "guard.violation"
  | "rate.limit"
  | "search.run"
  | "board.create"
  | "board.delete"
  | "board.share"
  | "board.unshare"
  | "collection.create"
  | "collection.update"
  | "collection.delete"
  | "collection.item.add"
  | "collection.item.remove"
  | "extension.token"
  | "extension.item"
  | "file.parse"
  | "palette.fetch";

const SECRET_PATTERNS = [
  /(?:api[_-]?key|token|secret|password|authorization|bearer)\s*[:=]\s*[^\s,;]+/gi,
  /sk-[a-zA-Z0-9_-]{12,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
];

/** Strip obvious secrets and query strings before persisting an audit detail. */
export function redactAuditDetail(detail: string): string {
  let safe = detail;
  for (const pattern of SECRET_PATTERNS) safe = safe.replace(pattern, "[redacted]");
  safe = safe.replace(/https?:\/\/[^\s"']+/g, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return "[url]";
    }
  });
  safe = safe.replace(/[\u0000-\u001f\u007f]/g, " ");
  return safe.slice(0, 600);
}

export async function audit(
  type: AuditType,
  detail: string,
  meta: { userId?: string | null; ip?: string | null } = {},
): Promise<void> {
  try {
    await db.auditEvent.create({
      data: {
        type,
        detail: redactAuditDetail(detail),
        userId: meta.userId ?? undefined,
        ip: meta.ip ?? undefined,
      },
    });
  } catch {
    // Audit failures must not break the request path. CI checks the table/triggers.
  }
}
