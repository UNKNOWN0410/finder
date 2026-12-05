import net from "node:net";
import ipaddr from "ipaddr.js";

export interface IpVerdict {
  allowed: boolean;
  reason: string;
  normalized: string;
  family: 4 | 6;
  embeddedIpv4?: string;
}

const BLOCKED_HOSTNAMES = [
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.internal",
];

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".lan",
  ".intranet",
  ".corp",
  ".localdomain",
];

/** Lowercase and drop the root dot. Brackets on IPv6 are removed. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  if (h.endsWith(".")) h = h.slice(0, -1);
  return h;
}

export function assertHostnameAllowed(host: string): { allowed: boolean; reason: string } {
  const h = normalizeHost(host);
  if (!h) return { allowed: false, reason: "Empty hostname" };
  if (BLOCKED_HOSTNAMES.includes(h)) {
    return { allowed: false, reason: `Blocked internal hostname: ${h}` };
  }
  if (BLOCKED_HOST_SUFFIXES.some((s) => h.endsWith(s))) {
    return { allowed: false, reason: `Blocked internal DNS suffix: ${h}` };
  }
  if (h.includes("%")) {
    return { allowed: false, reason: "IPv6 zone identifiers are not allowed" };
  }
  return { allowed: true, reason: "ok" };
}

/**
 * Parse legacy inet_aton forms (decimal, octal, hex, and short forms) into a
 * canonical dotted quad. WHATWG URL usually does this for us; this is defence
 * in depth for direct host strings and odd clients.
 */
export function parseLegacyIpv4(host: string): string | null {
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const values: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return null;
    let value: number;
    if (/^0x[0-9a-f]+$/i.test(part)) {
      value = parseInt(part.slice(2), 16);
    } else if (/^0[0-7]+$/.test(part)) {
      value = parseInt(part, 8);
    } else if (/^\d+$/.test(part)) {
      value = parseInt(part, 10);
    } else {
      return null;
    }
    if (!Number.isSafeInteger(value) || value < 0) return null;
    values.push(value);
  }
  const maxes = [0xffffffff, 0xffffff, 0xffff, 0xff];
  const max = maxes[values.length - 1];
  if (values[values.length - 1] > max) return null;
  if (values.slice(0, -1).some((v) => v > 0xff)) return null;

  let value = 0n;
  if (values.length === 1) {
    value = BigInt(values[0]);
  } else {
    for (let i = 0; i < values.length - 1; i++) {
      value = (value << 8n) | BigInt(values[i]);
    }
    const remaining = 4 - (values.length - 1);
    value = (value << BigInt(8 * remaining)) | BigInt(values[values.length - 1]);
  }
  const n = Number(value);
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

function ipv4Verdict(octets: number[]): IpVerdict {
  const [a, b, c] = octets;
  const ip = octets.join(".");
  const block = (reason: string): IpVerdict => ({
    allowed: false,
    reason,
    normalized: ip,
    family: 4,
  });

  if (a === 0) return block("Blocked IPv4 range 0.0.0.0/8 (this network)");
  if (a === 10) return block("Blocked private IPv4 range 10.0.0.0/8");
  if (a === 100 && b >= 64 && b <= 127) return block("Blocked CGNAT IPv4 range 100.64.0.0/10");
  if (a === 127) return block("Blocked loopback IPv4 range 127.0.0.0/8");
  if (a === 169 && b === 254) {
    if (c === 169 && octets[3] === 254) {
      return block("Blocked cloud metadata endpoint 169.254.169.254");
    }
    return block("Blocked link-local IPv4 range 169.254.0.0/16");
  }
  if (a === 172 && b >= 16 && b <= 31) return block("Blocked private IPv4 range 172.16.0.0/12");
  if (a === 192 && b === 0 && c === 0) return block("Blocked IETF protocol range 192.0.0.0/24");
  if (a === 192 && b === 0 && c === 2) return block("Blocked documentation range 192.0.2.0/24");
  if (a === 192 && b === 88 && c === 99) return block("Blocked 6to4 relay range 192.88.99.0/24");
  if (a === 192 && b === 168) return block("Blocked private IPv4 range 192.168.0.0/16");
  if (a === 198 && (b === 18 || b === 19)) return block("Blocked benchmarking range 198.18.0.0/15");
  if (a === 198 && b === 51 && c === 100) return block("Blocked documentation range 198.51.100.0/24");
  if (a === 203 && b === 0 && c === 113) return block("Blocked documentation range 203.0.113.0/24");
  if (a === 168 && b === 63 && c === 129 && octets[3] === 16) {
    return block("Blocked Azure wire-server address 168.63.129.16");
  }
  if (a >= 224 && a <= 239) return block("Blocked multicast IPv4 range 224.0.0.0/4");
  if (a >= 240) return block("Blocked reserved IPv4 range 240.0.0.0/4");
  return { allowed: true, reason: "Public IPv4", normalized: ip, family: 4 };
}

function embeddedIpv4FromWords(words: number[]): number[] {
  return [words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255];
}

function ipv6Verdict(parts: number[], normalized: string): IpVerdict {
  const block = (reason: string, embeddedIpv4?: string): IpVerdict => ({
    allowed: false,
    reason,
    normalized,
    family: 6,
    embeddedIpv4,
  });
  const nonzero = parts.some((p) => p !== 0);

  if (!nonzero) return block("Blocked unspecified IPv6 address ::");
  if (parts.slice(0, 7).every((p) => p === 0) && parts[7] === 1) {
    return block("Blocked IPv6 loopback ::1");
  }

  // ::ffff:0:0/96 — IPv4-mapped. Inspect the embedded address.
  if (parts.slice(0, 5).every((p) => p === 0) && parts[5] === 0xffff) {
    const v4 = embeddedIpv4FromWords(parts);
    const verdict = ipv4Verdict(v4);
    return {
      ...verdict,
      family: 6,
      normalized,
      embeddedIpv4: v4.join("."),
      reason: verdict.allowed
        ? "Public IPv4-mapped IPv6"
        : `IPv4-mapped IPv6 → ${verdict.reason}`,
    };
  }

  // ::/96 IPv4-compatible (deprecated), excluding :: and ::1.
  if (parts.slice(0, 6).every((p) => p === 0)) {
    const v4 = embeddedIpv4FromWords(parts);
    const verdict = ipv4Verdict(v4);
    return {
      ...verdict,
      family: 6,
      normalized,
      embeddedIpv4: v4.join("."),
      reason: verdict.allowed
        ? "Public IPv4-compatible IPv6"
        : `IPv4-compatible IPv6 → ${verdict.reason}`,
    };
  }

  // 64:ff9b::/96 NAT64 and 64:ff9b:1::/48 local NAT64.
  if (parts[0] === 0x0064 && parts[1] === 0xff9b) {
    return block("Blocked NAT64 translation range");
  }

  if ((parts[0] & 0xfe00) === 0xfc00) return block("Blocked unique-local IPv6 range fc00::/7");
  if ((parts[0] & 0xffc0) === 0xfe80) return block("Blocked link-local IPv6 range fe80::/10");
  if ((parts[0] & 0xffc0) === 0xfec0) return block("Blocked site-local IPv6 range fec0::/10");
  if ((parts[0] & 0xff00) === 0xff00) return block("Blocked multicast IPv6 range ff00::/8");
  if (parts[0] === 0x2001 && parts[1] === 0x0db8) return block("Blocked documentation range 2001:db8::/32");
  if (parts[0] === 0x0100 && parts[1] === 0 && parts[2] === 0 && parts[3] === 0) {
    return block("Blocked discard-only range 100::/64");
  }
  if (parts[0] === 0x2002) return block("Blocked 6to4 range 2002::/16");
  if (parts[0] === 0x2001 && (parts[1] & 0xfff0) === 0x0010) return block("Blocked ORCHID range 2001:10::/28");
  if (parts[0] === 0x2001 && (parts[1] & 0xfff0) === 0x0020) return block("Blocked ORCHIDv2 range 2001:20::/28");
  if (parts[0] === 0x2001 && parts[1] === 0x0002 && parts[2] === 0) {
    return block("Blocked benchmarking range 2001:2::/48");
  }
  if (parts[0] === 0x2001 && parts[1] === 0x0000) return block("Blocked Teredo range 2001::/32");
  if (parts[0] === 0x3ffe) return block("Blocked 6bone range 3ffe::/16");
  if ((parts[0] & 0xfff0) === 0x3ff0) return block("Blocked documentation range 3fff::/20");

  return { allowed: true, reason: "Public IPv6", normalized, family: 6 };
}

/** Validate a literal IP address (IPv4, IPv6, legacy encodings, mapped forms). */
export function classifyIp(input: string): IpVerdict {
  const raw = normalizeHost(input);
  if (net.isIPv4(raw)) {
    return ipv4Verdict(raw.split(".").map(Number));
  }
  if (net.isIPv6(raw)) {
    try {
      const parsed = ipaddr.parse(raw);
      if (parsed.kind() === "ipv6") {
        return ipv6Verdict((parsed as unknown as { parts: number[] }).parts, parsed.toString());
      }
      return ipv4Verdict((parsed as unknown as { octets: number[] }).octets);
    } catch {
      return { allowed: false, reason: "Unparseable IPv6 address", normalized: raw, family: 6 };
    }
  }
  const legacy = parseLegacyIpv4(raw);
  if (legacy) return ipv4Verdict(legacy.split(".").map(Number));
  return { allowed: false, reason: "Not an IP literal", normalized: raw, family: 6 };
}

export function isIpLiteral(host: string): boolean {
  const h = normalizeHost(host);
  return net.isIP(h) !== 0 || parseLegacyIpv4(h) !== null;
}

/** Convert any accepted host form to a canonical IP string (or null). */
export function canonicalIp(host: string): string | null {
  const h = normalizeHost(host);
  if (net.isIPv4(h) || net.isIPv6(h)) {
    if (net.isIPv6(h)) {
      try {
        const parsed = ipaddr.parse(h);
        return parsed.toString();
      } catch {
        return null;
      }
    }
    return h;
  }
  return parseLegacyIpv4(h);
}
