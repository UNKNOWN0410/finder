import { describe, expect, it } from "vitest";
import {
  assertHostnameAllowed,
  canonicalIp,
  classifyIp,
  isIpLiteral,
  normalizeHost,
  parseLegacyIpv4,
} from "@/lib/ip";

describe("classifyIp — IPv4", () => {
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "203.0.114.1"]) {
      expect(classifyIp(ip).allowed, ip).toBe(true);
    }
  });

  it("blocks loopback, private, link-local and reserved ranges", () => {
    const blocked = [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.254",
      "100.64.0.1",
      "127.0.0.1",
      "127.255.255.255",
      "169.254.1.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.8",
      "192.0.2.5",
      "192.88.99.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "239.255.255.250",
      "255.255.255.255",
    ];
    for (const ip of blocked) {
      expect(classifyIp(ip).allowed, ip).toBe(false);
    }
  });

  it("identifies the cloud metadata endpoint explicitly", () => {
    const verdict = classifyIp("169.254.169.254");
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toContain("169.254.169.254");
  });
});

describe("classifyIp — IPv6", () => {
  it("blocks loopback, unspecified, ULA, link-local and multicast", () => {
    for (const ip of ["::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1"]) {
      expect(classifyIp(ip).allowed, ip).toBe(false);
    }
  });

  it("blocks documentation, 6to4, NAT64 and Teredo", () => {
    for (const ip of ["2001:db8::1", "2002::1", "64:ff9b::7f00:1", "2001::1", "3ffe::1"]) {
      expect(classifyIp(ip).allowed, ip).toBe(false);
    }
  });

  it("blocks private IPv4 embedded in mapped and compatible forms", () => {
    for (const ip of ["::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::127.0.0.1"]) {
      const verdict = classifyIp(ip);
      expect(verdict.allowed, ip).toBe(false);
      expect(verdict.embeddedIpv4, ip).toBeTruthy();
    }
  });

  it("allows a public IPv4-mapped address", () => {
    const verdict = classifyIp("::ffff:8.8.8.8");
    expect(verdict.allowed).toBe(true);
    expect(verdict.embeddedIpv4).toBe("8.8.8.8");
  });
});

describe("legacy IPv4 encodings", () => {
  it("parses decimal, octal, hex and short forms", () => {
    expect(parseLegacyIpv4("2130706433")).toBe("127.0.0.1");
    expect(parseLegacyIpv4("0x7f000001")).toBe("127.0.0.1");
    expect(parseLegacyIpv4("0177.0.0.1")).toBe("127.0.0.1");
    expect(parseLegacyIpv4("127.1")).toBe("127.0.0.1");
    expect(parseLegacyIpv4("3232235521")).toBe("192.168.0.1");
  });

  it("rejects malformed or out-of-range parts", () => {
    expect(parseLegacyIpv4("1.2.3.4.5")).toBeNull();
    expect(parseLegacyIpv4("1.2.3.256")).toBeNull();
    expect(parseLegacyIpv4("example.com")).toBeNull();
    expect(parseLegacyIpv4("1..2")).toBeNull();
  });

  it("classifies legacy encodings through the same policy", () => {
    expect(classifyIp("2130706433").allowed).toBe(false);
    expect(classifyIp("0x7f000001").allowed).toBe(false);
    expect(isIpLiteral("0177.0.0.1")).toBe(true);
  });
});

describe("hostname policy", () => {
  it("blocks localhost, internal suffixes and metadata hostnames", () => {
    for (const host of ["localhost", "LOCALHOST.", "foo.local", "db.internal", "metadata.google.internal", "printer.lan"]) {
      expect(assertHostnameAllowed(host).allowed, host).toBe(false);
    }
  });

  it("allows public hostnames", () => {
    for (const host of ["example.com", "www.nist.gov", "sub.stackoverflow.com"]) {
      expect(assertHostnameAllowed(host).allowed, host).toBe(true);
    }
  });

  it("normalizes case, brackets, root dots and trailing dots", () => {
    expect(normalizeHost("[::1]")).toBe("::1");
    expect(normalizeHost("EXAMPLE.com.")).toBe("example.com");
  });

  it("returns canonical IP strings for mapped and legacy inputs", () => {
    expect(canonicalIp("0x7f000001")).toBe("127.0.0.1");
    expect(canonicalIp("::ffff:8.8.8.8")).toBe("::ffff:808:808");
    expect(canonicalIp("not-an-ip")).toBeNull();
  });
});
