import { describe, expect, it } from "vitest";
import { evaluateAudit, type Allowlist, type AuditReport } from "../scripts/audit-gate";

const report = (vulnerabilities: AuditReport["vulnerabilities"]): AuditReport => ({ vulnerabilities });

const allowlist = (entries: Allowlist["entries"]): Allowlist => ({ entries });

const allowedEntry = {
  package: "example-package",
  scope: "dev" as const,
  reason: "test",
  mitigation: "test",
  expires: "2027-01-01",
};

describe("dependency audit gate", () => {
  it("accepts a listed, unexpired high advisory", () => {
    const result = evaluateAudit(
      report({ "example-package": { name: "example-package", severity: "high" } }),
      allowlist([allowedEntry]),
      new Date("2026-11-01T00:00:00Z"),
    );
    expect(result.failures).toEqual([]);
    expect(result.accepted).toHaveLength(1);
  });

  it("fails an unlisted critical advisory", () => {
    const result = evaluateAudit(
      report({ "new-package": { name: "new-package", severity: "critical" } }),
      allowlist([allowedEntry]),
      new Date("2026-11-01T00:00:00Z"),
    );
    expect(result.failures[0]).toContain("not allowlisted");
    expect(result.unlisted).toEqual([{ package: "new-package", severity: "critical" }]);
  });

  it("fails an expired exception and does not silently accept it", () => {
    const result = evaluateAudit(
      report({ "example-package": { name: "example-package", severity: "high" } }),
      allowlist([{ ...allowedEntry, expires: "2026-01-01" }]),
      new Date("2026-11-01T00:00:00Z"),
    );
    expect(result.accepted).toHaveLength(0);
    expect(result.expired).toHaveLength(1);
    expect(result.failures[0]).toContain("expired");
  });

  it("ignores low and moderate advisories at this gate", () => {
    const result = evaluateAudit(
      report({
        low: { name: "low", severity: "low" },
        moderate: { name: "moderate", severity: "moderate" },
      }),
      allowlist([]),
      new Date("2026-11-01T00:00:00Z"),
    );
    expect(result.failures).toEqual([]);
  });
});
