/**
 * Dependency audit gate.
 *
 * `npm audit` alone either fails on accepted, documented risk or is ignored by
 * everyone. This gate requires every high/critical advisory to be listed in
 * security/audit-allowlist.json with a scope, mitigation and expiry date.
 * New advisories and expired exceptions fail.
 *
 * Usage: npm run security:audit
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface AuditVia {
  source?: string;
  name?: string;
  title?: string;
  url?: string;
  severity?: string;
  range?: string;
}

export interface AuditEntry {
  name: string;
  severity: "info" | "low" | "moderate" | "high" | "critical";
  range?: string;
  via?: Array<AuditVia | string>;
  fixAvailable?: unknown;
}

export interface AuditReport {
  vulnerabilities?: Record<string, AuditEntry>;
  metadata?: { vulnerabilities?: Record<string, number> };
}

export interface AllowEntry {
  package: string;
  scope: "dev" | "build" | "runtime";
  reason: string;
  mitigation: string;
  expires: string;
}

export interface Allowlist {
  entries: AllowEntry[];
}

export interface GateResult {
  failures: string[];
  accepted: Array<{ package: string; severity: string; expires: string; scope: string }>;
  unlisted: Array<{ package: string; severity: string }>;
  expired: Array<{ package: string; expires: string }>;
}

const GATED = new Set(["high", "critical"]);

export function evaluateAudit(report: AuditReport, allowlist: Allowlist, now = new Date()): GateResult {
  const failures: string[] = [];
  const accepted: GateResult["accepted"] = [];
  const unlisted: GateResult["unlisted"] = [];
  const expired: GateResult["expired"] = [];
  const byPackage = new Map(allowlist.entries.map((entry) => [entry.package, entry]));

  for (const [name, entry] of Object.entries(report.vulnerabilities ?? {})) {
    if (!GATED.has(entry.severity)) continue;
    const allowed = byPackage.get(name);
    if (!allowed) {
      unlisted.push({ package: name, severity: entry.severity });
      failures.push(`${name}: ${entry.severity} advisory is not allowlisted`);
      continue;
    }
    const expiry = new Date(`${allowed.expires}T23:59:59Z`);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() < now.getTime()) {
      expired.push({ package: name, expires: allowed.expires });
      failures.push(`${name}: allowlist entry expired on ${allowed.expires}`);
      continue;
    }
    accepted.push({ package: name, severity: entry.severity, expires: allowed.expires, scope: allowed.scope });
  }

  return { failures, accepted, unlisted, expired };
}

function runNpmAudit(): AuditReport {
  const result = spawnSync("npm", ["audit", "--json"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = result.stdout?.trim();
  if (!output) {
    throw new Error(result.stderr?.trim() || "npm audit produced no output");
  }
  return JSON.parse(output) as AuditReport;
}

function main(): void {
  const allowlistPath = path.join(process.cwd(), "security", "audit-allowlist.json");
  const allowlist = JSON.parse(fs.readFileSync(allowlistPath, "utf8")) as Allowlist;
  const report = runNpmAudit();
  const result = evaluateAudit(report, allowlist);

  for (const item of result.accepted) {
    console.log(`accepted  ${item.package.padEnd(18)} ${item.severity.padEnd(8)} ${item.scope.padEnd(8)} expires ${item.expires}`);
  }
  for (const item of result.unlisted) {
    console.log(`UNLISTED  ${item.package.padEnd(18)} ${item.severity}`);
  }
  for (const item of result.expired) {
    console.log(`EXPIRED   ${item.package.padEnd(18)} (${item.expires})`);
  }

  const totals = report.metadata?.vulnerabilities;
  if (totals) {
    console.log(
      `audit totals: critical=${totals.critical ?? 0} high=${totals.high ?? 0} moderate=${totals.moderate ?? 0} low=${totals.low ?? 0}`,
    );
  }
  console.log(`accepted ${result.accepted.length}, unlisted ${result.unlisted.length}, expired ${result.expired.length}`);

  if (result.failures.length) {
    for (const failure of result.failures) console.error(`FAIL ${failure}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && process.argv[1].endsWith("audit-gate.ts")) {
  main();
}
