import { isIP } from "node:net";
import { describe, expect, it } from "vitest";

import { canonicalIp, ipFamily } from "./ip-address";

describe("canonicalIp", () => {
  it("writes IPv6 in its one short form (RFC 5952), however it was spelled", () => {
    const short = "2001:db8::7";
    for (const spelled of [
      "2001:db8::7",
      "2001:0db8:0000:0000:0000:0000:0000:0007",
      "2001:DB8:0:0:0:0:0:7",
      "2001:db8:0::0:7",
      " 2001:db8::0007 ",
    ]) {
      expect(canonicalIp(spelled), spelled).toBe(short);
    }
    // The longest run of zeros is the one shortened; the first on a tie.
    expect(canonicalIp("2001:0:0:1:0:0:0:1")).toBe("2001:0:0:1::1");
    expect(canonicalIp("2001:db8:0:0:1:0:0:1")).toBe("2001:db8::1:0:0:1");
    // A single zero group stays (no "::" for one group).
    expect(canonicalIp("2001:db8:0:1:1:1:1:1")).toBe("2001:db8:0:1:1:1:1:1");
    expect(canonicalIp("0:0:0:0:0:0:0:0")).toBe("::");
    expect(canonicalIp("0:0:0:0:0:0:0:1")).toBe("::1");
    expect(canonicalIp("fe80:0:0:0:0:0:0:1")).toBe("fe80::1");
  });

  it("takes off brackets, a zone and a port", () => {
    expect(canonicalIp("[2001:db8::7]:443")).toBe("2001:db8::7");
    expect(canonicalIp("[2001:0db8::0007]")).toBe("2001:db8::7");
    expect(canonicalIp("fe80::1%eth0")).toBe("fe80::1");
    expect(canonicalIp("[fe80::1%25en0]:80")).toBe("fe80::1");
    expect(canonicalIp("198.51.100.7:4431")).toBe("198.51.100.7");
    // CloudFront-Viewer-Address: always "ip:port", IPv6 unbracketed.
    expect(canonicalIp("2001:db8::7:46532", { withPort: true })).toBe("2001:db8::7");
    expect(canonicalIp("2001:0db8:0:0:0:0:0:7:46532", { withPort: true })).toBe("2001:db8::7");
    expect(canonicalIp("198.51.100.7:46532", { withPort: true })).toBe("198.51.100.7");
    expect(canonicalIp("[2001:db8::7]:46532", { withPort: true })).toBe("2001:db8::7");
    // Without a port where one must be: not an address.
    expect(canonicalIp("198.51.100.7", { withPort: true })).toBeNull();
  });

  it("unwraps an IPv4-mapped IPv6 address, dotted or in hex", () => {
    expect(canonicalIp("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(canonicalIp("::FFFF:198.51.100.7")).toBe("198.51.100.7");
    expect(canonicalIp("0:0:0:0:0:ffff:c633:6407")).toBe("198.51.100.7");
    expect(canonicalIp("[::ffff:198.51.100.7]:443")).toBe("198.51.100.7");
    expect(canonicalIp("::ffff:198.51.100.7:443", { withPort: true })).toBe("198.51.100.7");
    // Not mapped: another prefix stays IPv6 (the IPv4 tail in hex).
    expect(canonicalIp("64:ff9b::198.51.100.7")).toBe("64:ff9b::c633:6407");
  });

  it("refuses what isn't an address", () => {
    for (const bad of ["", " ", "unknown", "198.51.100", "198.51.100.256", "01.2.3.4", "1.2.3.4.5", "2001:db8:::7", "2001:db8::7::1", "1:2:3:4:5:6:7:8:9", "12345::1", "::ffff:1.2.3.999", "g::1", "1:2:3:4:5:6:7::8", "[2001:db8::7"]) {
      expect(canonicalIp(bad), bad).toBeNull();
    }
    expect(canonicalIp(null)).toBeNull();
    expect(canonicalIp(undefined)).toBeNull();
  });

  it("agrees with Node's own parser on what is an address, and gives one Node accepts", () => {
    const samples = [
      "198.51.100.7", "0.0.0.0", "255.255.255.255", "2001:db8::7", "::", "::1", "1::", "1:2:3:4:5:6:7:8",
      "1::8", "1:2::7:8", "::2:3:4:5:6:7:8", "1:2:3:4:5:6:7::", "::ffff:10.0.0.1", "2001:db8::10.0.0.1",
      "1:2:3:4:5:6::", "abcd:ef01:2345:6789:abcd:ef01:2345:6789",
    ];
    for (const ip of samples) {
      const c = canonicalIp(ip);
      expect(c, ip).not.toBeNull();
      expect(isIP(c!), `${ip} -> ${c}`).not.toBe(0);
      // Canonical is a fixed point.
      expect(canonicalIp(c), c!).toBe(c);
    }
  });

  it("tells IPv4 from IPv6", () => {
    expect(ipFamily("198.51.100.7")).toBe("ipv4");
    expect(ipFamily("2001:db8::7")).toBe("ipv6");
    expect(ipFamily("nope")).toBeNull();
    expect(ipFamily(null)).toBeNull();
  });
});
