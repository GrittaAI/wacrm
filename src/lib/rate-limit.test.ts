import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetClientIpLogForTests,
  __resetRateLimitForTests,
  checkClientRateLimit,
  checkRateLimit,
  getClientIp,
  cloudfrontXffPosition,
  isSharedAddress,
  logClientIpShapeOnce,
  rateLimitResponse,
  sameIp,
} from "./rate-limit";

const OPTS = { limit: 3, windowMs: 60_000 };

describe("checkRateLimit", () => {
  beforeEach(() => {
    __resetRateLimitForTests();
  });

  it("permits the first request and decrements remaining", () => {
    const result = checkRateLimit("user:1", OPTS);
    expect(result).toMatchObject({
      success: true,
      remaining: 2,
      limit: 3,
    });
    expect(result.reset).toBeGreaterThan(Date.now());
  });

  it("permits exactly `limit` requests then rejects the next", () => {
    expect(checkRateLimit("user:1", OPTS).success).toBe(true);
    expect(checkRateLimit("user:1", OPTS).success).toBe(true);
    expect(checkRateLimit("user:1", OPTS).success).toBe(true);
    const over = checkRateLimit("user:1", OPTS);
    expect(over.success).toBe(false);
    expect(over.remaining).toBe(0);
  });

  it("keeps separate counters per key", () => {
    checkRateLimit("user:1", OPTS);
    checkRateLimit("user:1", OPTS);
    checkRateLimit("user:1", OPTS);
    // user:1 is at the cap, user:2 should still be unaffected.
    const other = checkRateLimit("user:2", OPTS);
    expect(other.success).toBe(true);
    expect(other.remaining).toBe(2);
  });

  it("opens a fresh window after `windowMs` elapses", () => {
    vi.useFakeTimers();
    try {
      const t0 = new Date("2026-05-01T00:00:00Z").getTime();
      vi.setSystemTime(t0);
      __resetRateLimitForTests();

      checkRateLimit("user:1", OPTS);
      checkRateLimit("user:1", OPTS);
      checkRateLimit("user:1", OPTS);
      expect(checkRateLimit("user:1", OPTS).success).toBe(false);

      // Jump just past the window.
      vi.setSystemTime(t0 + OPTS.windowMs + 1);
      const refreshed = checkRateLimit("user:1", OPTS);
      expect(refreshed.success).toBe(true);
      expect(refreshed.remaining).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("rateLimitResponse", () => {
  it("returns a 429 with retry / X-RateLimit headers", async () => {
    const reset = Date.now() + 30_000;
    const res = rateLimitResponse({
      success: false,
      remaining: 0,
      reset,
      limit: 60,
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("60");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/rate limit/i);
  });

  it("clamps Retry-After to a minimum of 1 second", () => {
    // Reset already in the past — the ceiling math would otherwise give 0.
    const res = rateLimitResponse({
      success: false,
      remaining: 0,
      reset: Date.now() - 5_000,
      limit: 10,
    });
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
  });
});

describe("RATE_LIMITS presets", () => {
  it("send and broadcast are budgeted per minute", async () => {
    __resetRateLimitForTests();
    // Importing here so the presets stay close to their assertions.
    const { RATE_LIMITS } = await import("./rate-limit");
    expect(RATE_LIMITS.send.windowMs).toBe(60_000);
    expect(RATE_LIMITS.broadcast.windowMs).toBe(60_000);
  });

  it("the broadcast budget carries a campaign's per-batch call pattern", async () => {
    __resetRateLimitForTests();
    const { RATE_LIMITS } = await import("./rate-limit");
    // A campaign is NOT one call: the wizard posts a batch of 10
    // recipients roughly every 1–2 s, so it needs ~45+ calls of headroom
    // per minute. Sized below that, every batch past the cap comes back
    // 429 and its recipients are written off as failed (issue #472).
    expect(RATE_LIMITS.broadcast.limit).toBeGreaterThanOrEqual(45);
  });
});

afterEach(() => {
  __resetRateLimitForTests();
});

describe("getClientIp", () => {
  const req = (headers: Record<string, string>) =>
    new Request("https://x.test/api/invitations/t/peek", { headers });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ignores x-real-ip, which a script can set (Amplify doesn't write it)", () => {
    expect(
      getClientIp(req({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" })),
    ).toBe("1.1.1.1");
    expect(getClientIp(req({ "x-real-ip": "203.0.113.7" }))).toBe("unknown");
  });

  it("reads x-real-ip only when TRUST_X_REAL_IP=1", () => {
    vi.stubEnv("TRUST_X_REAL_IP", "1");
    expect(
      getClientIp(req({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" })),
    ).toBe("203.0.113.7");
  });

  it("skips TRUSTED_PROXY_HOPS entries the hosting appends after the visitor's", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    expect(
      getClientIp(req({ "x-forwarded-for": "6.6.6.6, 198.51.100.4, 10.0.0.9" })),
    ).toBe("198.51.100.4");
  });

  it("reads only CLIENT_IP_HEADER when set, without its port", () => {
    vi.stubEnv("CLIENT_IP_HEADER", "CloudFront-Viewer-Address");
    expect(
      getClientIp(req({ "cloudfront-viewer-address": "198.51.100.7:46532", "x-forwarded-for": "1.1.1.1" })),
    ).toBe("198.51.100.7");
    expect(
      getClientIp(req({ "cloudfront-viewer-address": "2001:db8::7:46532" })),
    ).toBe("2001:db8::7");
    expect(getClientIp(req({ "x-forwarded-for": "1.1.1.1" }))).toBe("unknown");
  });

  it("uses the rightmost x-forwarded-for hop, which the last proxy appended", () => {
    expect(
      getClientIp(req({ "x-forwarded-for": "6.6.6.6, 198.51.100.4" })),
    ).toBe("198.51.100.4");
  });

  it("cannot be rotated by a client-supplied leftmost entry", () => {
    const first = getClientIp(req({ "x-forwarded-for": "10.0.0.1, 198.51.100.4" }));
    const second = getClientIp(req({ "x-forwarded-for": "10.0.0.2, 198.51.100.4" }));
    expect(first).toBe(second);
  });

  it("ignores empty hops and blank headers", () => {
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.4, " }))).toBe(
      "198.51.100.4",
    );
    expect(getClientIp(req({ "x-forwarded-for": " , " }))).toBe(
      "unknown",
    );
  });

  it("falls back to a constant with no proxy headers", () => {
    expect(getClientIp(req({}))).toBe("unknown");
  });

  it("on Amplify: CloudFront-Viewer-Address is the visitor, not the edge at the end of x-forwarded-for", () => {
    // What reaches the app there: "<sent>, <visitor>, <edge>".
    const amplify = {
      "x-forwarded-for": "7.7.7.7, 198.51.100.7, 130.176.10.20",
      "cloudfront-viewer-address": "198.51.100.7:51234",
      via: "2.0 abc.cloudfront.net (CloudFront)",
    };
    expect(getClientIp(req(amplify))).toBe("198.51.100.7");
    // Two visitors through the same edge get two buckets.
    expect(
      getClientIp(req({ ...amplify, "x-forwarded-for": "198.51.100.8, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.8:4000" })),
    ).toBe("198.51.100.8");
    expect(
      getClientIp(req({ "x-forwarded-for": "2001:db8::7, 130.176.10.20", "cloudfront-viewer-address": "2001:db8::7:46532" })),
    ).toBe("2001:db8::7");
  });

  it("round 4: a viewer address that isn't the entry CloudFront appended is forged: unknown", () => {
    const cf = { via: "2.0 abc.cloudfront.net (CloudFront)" };
    // A visitor sends its own CloudFront-Viewer-Address (CloudFront left it alone).
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "203.0.113.99:1" })),
    ).toBe("unknown");
    // ...or puts the forged address first in X-Forwarded-For too: still not the entry CloudFront appended.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "203.0.113.99, 198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "203.0.113.99:1" })),
    ).toBe("unknown");
    // Matching the edge (the last entry) isn't the visitor either.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "130.176.10.20:1" })),
    ).toBe("unknown");
    // A viewer address with no X-Forwarded-For at all.
    expect(getClientIp(req({ "cloudfront-viewer-address": "198.51.100.7:1" }))).toBe("unknown");
    // A forged private address is unknown too (never a bypass: see checkClientRateLimit).
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "10.0.0.1, 130.176.10.20", "cloudfront-viewer-address": "10.0.0.1:1" })),
    ).toBe("unknown");
  });

  it("round 4: CLOUDFRONT_XFF_POSITION picks which entry from the right CloudFront appended", () => {
    const h = { "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.7:1" };
    expect(cloudfrontXffPosition({})).toBe(1);
    vi.stubEnv("CLOUDFRONT_XFF_POSITION", "0");
    expect(getClientIp(req(h))).toBe("unknown");
    expect(getClientIp(req({ ...h, "x-forwarded-for": "6.6.6.6, 198.51.100.7" }))).toBe("198.51.100.7");
    vi.stubEnv("CLOUDFRONT_XFF_POSITION", "2");
    expect(getClientIp(req({ ...h, "x-forwarded-for": "198.51.100.7, 10.1.1.1, 130.176.10.20" }))).toBe("198.51.100.7");
    vi.stubEnv("CLOUDFRONT_XFF_POSITION", "nonsense");
    expect(getClientIp(req(h))).toBe("198.51.100.7");
  });

  it("through CloudFront without the viewer address: unknown, never the shared edge", () => {
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", via: "2.0 abc.cloudfront.net (CloudFront)" }))).toBe("unknown");
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", "x-amz-cf-id": "abc==" }))).toBe("unknown");
    // Unless the hops are set on purpose.
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    expect(getClientIp(req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", via: "2.0 abc.cloudfront.net (CloudFront)" }))).toBe("198.51.100.7");
  });

  it("TRUST_CLOUDFRONT_VIEWER_ADDRESS=0 ignores the header (hosting not behind CloudFront)", () => {
    vi.stubEnv("TRUST_CLOUDFRONT_VIEWER_ADDRESS", "0");
    expect(getClientIp(req({ "cloudfront-viewer-address": "198.51.100.7:1", "x-forwarded-for": "203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("round 5: the viewer address matches its X-Forwarded-For entry however each header spells it", () => {
    const cf = { via: "2.0 abc.cloudfront.net (CloudFront)" };
    // Long IPv6 in one header, short in the other (either way round).
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "2001:db8::7, 130.176.10.20", "cloudfront-viewer-address": "2001:0db8:0000:0000:0000:0000:0000:0007:46532" })),
    ).toBe("2001:db8::7");
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "2001:0DB8:0:0:0:0:0:7, 130.176.10.20", "cloudfront-viewer-address": "2001:db8::7:46532" })),
    ).toBe("2001:db8::7");
    // Brackets and a port on the X-Forwarded-For entry.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "[2001:db8::7]:443, 130.176.10.20", "cloudfront-viewer-address": "2001:db8::7:46532" })),
    ).toBe("2001:db8::7");
    // An IPv4 visitor written as IPv4-mapped IPv6 in one header.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "::ffff:198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.7:51234" })),
    ).toBe("198.51.100.7");
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "::ffff:198.51.100.7:51234" })),
    ).toBe("198.51.100.7");
    // An IPv4 entry with a port, upper-case and spaces don't matter either.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": " 198.51.100.7:8080 , 130.176.10.20", "cloudfront-viewer-address": " 198.51.100.7:1 " })),
    ).toBe("198.51.100.7");
    // A different address is still a forgery, in any spelling.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "2001:db8::7, 130.176.10.20", "cloudfront-viewer-address": "2001:0db8:0:0:0:0:0:8:1" })),
    ).toBe("unknown");
    // Something that isn't an address matches nothing.
    expect(
      getClientIp(req({ ...cf, "x-forwarded-for": "garbage, 130.176.10.20", "cloudfront-viewer-address": "garbage:1" })),
    ).toBe("unknown");
    expect(sameIp("2001:db8::7", "2001:0db8::0:7")).toBe(true);
    expect(sameIp("::ffff:198.51.100.7", "198.51.100.7")).toBe(true);
    expect(sameIp("nope", "nope")).toBe(false);
  });

  it("round 5: one visitor in two spellings is one key", () => {
    expect(getClientIp(req({ "x-forwarded-for": "2001:0DB8:0000::0007" }))).toBe("2001:db8::7");
    expect(getClientIp(req({ "x-forwarded-for": "::ffff:198.51.100.4" }))).toBe("198.51.100.4");
    expect(getClientIp(req({ "x-forwarded-for": "[2001:db8::7]:443" }))).toBe("2001:db8::7");
    vi.stubEnv("TRUST_X_REAL_IP", "1");
    expect(getClientIp(req({ "x-real-ip": "2001:db8:0:0::7" }))).toBe("2001:db8::7");
  });

  it("a private, loopback or carrier-NAT address is a proxy's: unknown", () => {
    for (const ip of ["10.0.0.9", "172.20.1.1", "192.168.1.4", "127.0.0.1", "100.64.3.2", "169.254.1.1", "::1", "fd00::1", "fe80::1", "::ffff:10.1.2.3"]) {
      expect(isSharedAddress(ip), ip).toBe(true);
      expect(getClientIp(req({ "x-forwarded-for": ip })), ip).toBe("unknown");
    }
    for (const ip of ["198.51.100.4", "172.32.0.1", "2001:db8::1", "100.128.0.1"]) expect(isSharedAddress(ip), ip).toBe(false);
    expect(isSharedAddress("not-an-ip")).toBe(true);
  });
});

describe("checkClientRateLimit", () => {
  const req = (headers: Record<string, string>) => new Request("https://x.test/api/forms/k", { headers });
  const OPTS2 = { limit: 2, windowMs: 60_000 };

  beforeEach(() => {
    __resetRateLimitForTests();
    __resetClientIpLogForTests();
  });

  it("counts per visitor", () => {
    const a = req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.7:1" });
    const b = req({ "x-forwarded-for": "198.51.100.8, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.8:1" });
    expect(checkClientRateLimit("t", a, OPTS2).success).toBe(true);
    expect(checkClientRateLimit("t", a, OPTS2).success).toBe(true);
    expect(checkClientRateLimit("t", a, OPTS2).success).toBe(false);
    expect(checkClientRateLimit("t", b, OPTS2).success).toBe(true);
  });

  it("round 4: no per-visitor address means one shared bucket per route, ten times the limit", () => {
    const shared = req({ "x-forwarded-for": "10.0.0.9" });
    for (let i = 0; i < 20; i++) expect(checkClientRateLimit("t", shared, OPTS2).success, `post ${i + 1}`).toBe(true);
    expect(checkClientRateLimit("t", shared, OPTS2).success).toBe(false);
    // Forged viewer addresses all land in that same bucket: no fresh budget per request.
    const forged = (n: number) => req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": `203.0.113.${n}:1` });
    expect(checkClientRateLimit("t", forged(1), OPTS2).success).toBe(false);
    expect(checkClientRateLimit("t", forged(2), OPTS2).success).toBe(false);
    // Another route has its own shared bucket; a real visitor its own.
    expect(checkClientRateLimit("other", shared, OPTS2).success).toBe(true);
    expect(checkClientRateLimit("t", req({ "x-forwarded-for": "198.51.100.30" }), OPTS2).success).toBe(true);
  });

  it("logs the header shape once per kind per server start, without any address", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const r = req({ "x-forwarded-for": "7.7.7.7, 198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.7:5", via: "2.0 x.cloudfront.net (CloudFront)" });
      logClientIpShapeOnce(r);
      logClientIpShapeOnce(r);
      expect(info).toHaveBeenCalledTimes(1);
      const line = info.mock.calls[0].join(" ");
      expect(line).not.toMatch(/198\.51|7\.7\.7|130\.176/);
      expect(line).toContain('"xForwardedForEntries":3');
      expect(line).toContain('"viewerAddressIsXffEntryFromRight":1');
      expect(line).toContain('"expectedXffEntryFromRight":1');
      expect(line).toContain('"viewerMatchesExpectedEntry":true');
      expect(line).toContain('"picked":"cloudfront-viewer-address"');
    } finally {
      info.mockRestore();
    }
  });

  it("round 5: logs once per kind of result (IPv4/IPv6, matched or not), never an address", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const cf = { via: "2.0 x.cloudfront.net (CloudFront)" };
      const v4ok = req({ ...cf, "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "198.51.100.7:5" });
      const v4bad = req({ ...cf, "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "203.0.113.5:5" });
      const v6ok = req({ ...cf, "x-forwarded-for": "2001:0db8::0007, 130.176.10.20", "cloudfront-viewer-address": "2001:db8::7:5" });
      const v6bad = req({ ...cf, "x-forwarded-for": "2001:db8::7, 130.176.10.20", "cloudfront-viewer-address": "2001:db8::9:5" });
      const none = req({ "x-forwarded-for": "198.51.100.7" });
      for (const r of [v4ok, v4bad, v6ok, v6bad, none, v4ok, v6ok, v4bad, v6bad, none]) logClientIpShapeOnce(r);
      expect(info).toHaveBeenCalledTimes(5);
      const lines = info.mock.calls.map((c) => c.join(" "));
      for (const line of lines) expect(line).not.toMatch(/198\.51|203\.0|130\.176|2001|db8/);
      const kinds = lines.map((l) => /"kind":"([^"]+)"/.exec(l)?.[1]);
      expect(kinds).toEqual(["ipv4-matched", "ipv4-not-matched", "ipv6-matched", "ipv6-not-matched", "no-viewer-address"]);
      expect(lines[2]).toContain('"picked":"cloudfront-viewer-address"');
      expect(lines[3]).toContain('"picked":"unknown (viewer-not-xff-entry)"');
    } finally {
      info.mockRestore();
    }
  });

  it("the shape log says when the viewer header didn't match, still without any address", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      logClientIpShapeOnce(req({ "x-forwarded-for": "198.51.100.7, 130.176.10.20", "cloudfront-viewer-address": "203.0.113.5:9", via: "2.0 x.cloudfront.net (CloudFront)" }));
      const line = info.mock.calls[0].join(" ");
      expect(line).not.toMatch(/198\.51|203\.0|130\.176/);
      expect(line).toContain('"viewerAddressIsXffEntryFromRight":null');
      expect(line).toContain('"viewerMatchesExpectedEntry":false');
      expect(line).toContain('"picked":"unknown (viewer-not-xff-entry)"');
    } finally {
      info.mockRestore();
    }
  });
});
