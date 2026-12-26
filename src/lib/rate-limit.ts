/**
 * In-memory per-key rate limiter.
 *
 * Fixed-window counter (not token bucket): every identifier gets a
 * fresh N-request budget each window. Simple, allocation-light, and
 * fine for a single-instance VPS — which is how forkers of this
 * template will usually deploy.
 *
 * Trade-off: a single Node process holds the Map, so horizontal scale
 * (multiple regions, multiple Hostinger nodes, Vercel serverless fan-
 * out) silently defeats the limit. If you scale beyond one instance,
 * swap the `check` implementation for Redis / Upstash / Cloudflare
 * Durable Objects keeping the same return shape. The call sites won't
 * change.
 *
 * Memory: entries are ~50 bytes each. With LIGHT_SWEEP below, expired
 * keys get cleared opportunistically on every ~1 000th call, so a
 * healthy instance stays in the low-MB range even with thousands of
 * distinct users. No background timer — works in serverless edge
 * runtimes that don't keep timers alive across requests.
 */

import { NextResponse } from 'next/server';
import { getT } from '@/lib/i18n/translate';
import { canonicalIp, ipFamily } from '@/lib/ip-address';

const t = getT('LibErrors');

export interface RateLimitOptions {
  /** Max requests allowed in `windowMs`. */
  limit: number;
  /** Window size, milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  success: boolean;
  /** Requests still allowed in the current window. */
  remaining: number;
  /** Unix ms when the bucket refills. */
  reset: number;
  limit: number;
}

interface Entry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Entry>();

// Opportunistic cleanup. Running a sweep on every call would be
// quadratic; running it 1-in-N lets the Map self-drain without a
// background timer.
const LIGHT_SWEEP_EVERY = 1000;
let callsSinceSweep = 0;

function sweepExpired(now: number) {
  for (const [k, v] of buckets) {
    if (v.resetAt <= now) buckets.delete(k);
  }
}

export function checkRateLimit(
  key: string,
  { limit, windowMs }: RateLimitOptions,
): RateLimitResult {
  const now = Date.now();

  callsSinceSweep += 1;
  if (callsSinceSweep >= LIGHT_SWEEP_EVERY) {
    callsSinceSweep = 0;
    sweepExpired(now);
  }

  const entry = buckets.get(key);

  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { success: true, remaining: limit - 1, reset: now + windowMs, limit };
  }

  if (entry.count >= limit) {
    return { success: false, remaining: 0, reset: entry.resetAt, limit };
  }

  entry.count += 1;
  return {
    success: true,
    remaining: limit - entry.count,
    reset: entry.resetAt,
    limit,
  };
}

/**
 * The visitor's address, for per-visitor limits on public routes, or
 * "unknown" when no address the hosting wrote can be trusted to tell
 * visitors apart. DECISIONS.md, 2026-12-25 (lead source rounds 3 and 4).
 *
 * Only a header the hosting itself writes can be trusted: anything else
 * a script can set to a fresh value on every request and so get a fresh
 * budget each time. What reaches the app on AWS Amplify Hosting (SSR
 * compute behind Amplify's own CloudFront):
 *
 *  - X-Forwarded-For: what the visitor sent, then the visitor's address
 *    (CloudFront appends it), then a CloudFront edge address that
 *    Amplify's compute appends ("<sent>, <visitor>, <edge>"). The LAST
 *    entry is therefore an edge server shared by many visitors, not the
 *    visitor: keying on it would put a whole city in one bucket.
 *  - CloudFront-Viewer-Address, "ip:port" of the visitor's connection.
 *    CloudFront writes it when the distribution asks for it, but we
 *    can't see Amplify's settings, and if CloudFront doesn't write it a
 *    visitor's own header passes through. So it is believed only when
 *    its address is the X-Forwarded-For entry CloudFront appended
 *    (CLOUDFRONT_XFF_POSITION from the right, default 1: the one before
 *    the edge's), which a visitor can't choose. Anything else is
 *    "unknown" (round 4, M-1).
 *
 * In order:
 *  1. CLIENT_IP_HEADER (env, optional): read only this header (e.g.
 *     "cloudfront-viewer-address"). Nothing else is consulted.
 *  2. TRUST_X_REAL_IP=1 (env): X-Real-IP, for a proxy that overwrites it.
 *  3. CloudFront-Viewer-Address when it matches the entry above, unless
 *     TRUST_CLOUDFRONT_VIEWER_ADDRESS=0 (hosting that isn't behind
 *     CloudFront). Present but not matching: "unknown".
 *  4. X-Forwarded-For, TRUSTED_PROXY_HOPS (env) entries from the right
 *     (0: the last). Not set and the request came through CloudFront
 *     (Via names it, or X-Amz-Cf-Id is there) but without step 3's
 *     header: "unknown", because the last entry may be the edge.
 *
 * Every address is compared and used in one spelling (canonicalIp,
 * round 5): an IPv6 visitor written long in one header and short in the
 * other, or an IPv4 visitor written as ::ffff:a.b.c.d, is one visitor.
 *
 * A private, loopback or shared (carrier NAT) address is "unknown" too:
 * it is a proxy's, the same for everyone behind it. For "unknown",
 * `checkClientRateLimit` counts the route's posts in one shared bucket
 * with ten times the per-visitor limit (per server), so a forged or
 * missing address never means no limit at all.
 */
export function getClientIp(request: Request): string {
  return pickClientIp(request).ip ?? 'unknown';
}

type IpSource = 'client-ip-header' | 'x-real-ip' | 'cloudfront-viewer-address' | 'x-forwarded-for' | 'none';

type Picked = { ip: string | null; from: IpSource; refused?: string };

/** Which X-Forwarded-For entry, from the right, CloudFront appended (the visitor's). Default 1. */
export function cloudfrontXffPosition(env: Record<string, string | undefined> = processEnv()): number {
  const raw = env.CLOUDFRONT_XFF_POSITION?.trim();
  if (!raw) return 1;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : 1;
}

function processEnv(): Record<string, string | undefined> {
  return typeof process !== 'undefined' ? process.env : {};
}

/**
 * X-Forwarded-For's entries, each in canonicalIp's one spelling (an entry
 * that isn't an address stays as written, so it matches nothing and
 * counts as no address).
 */
function xffEntries(h: Headers): string[] {
  return (h.get('x-forwarded-for') ?? '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean)
    .map((hop) => canonicalIp(hop) ?? hop);
}

/**
 * The same address, however each header spells it (round 5): both sides
 * in canonicalIp's form, so "2001:0db8:0:0::7" and "2001:db8::7", or
 * "::ffff:198.51.100.7" and "198.51.100.7", are one visitor. Something
 * that isn't an address never matches.
 */
export function sameIp(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = canonicalIp(a);
  return x !== null && x === canonicalIp(b);
}

function pickClientIp(request: Request): Picked {
  const env = processEnv();
  const h = request.headers;
  const only = env.CLIENT_IP_HEADER?.trim().toLowerCase();
  if (only) {
    const raw = h.get(only)?.split(',')[0]?.trim();
    return usable(raw ? canonicalIp(raw, { withPort: only === 'cloudfront-viewer-address' }) : null, 'client-ip-header');
  }
  if (env.TRUST_X_REAL_IP === '1') {
    const realIp = h.get('x-real-ip')?.trim();
    if (realIp) return usable(canonicalIp(realIp), 'x-real-ip');
  }
  if (env.TRUST_CLOUDFRONT_VIEWER_ADDRESS !== '0') {
    const viewer = h.get('cloudfront-viewer-address')?.trim();
    if (viewer) {
      // Believed only when it is the entry CloudFront appended to
      // X-Forwarded-For: a visitor who forges the header can't also
      // choose that entry (round 4, M-1).
      // Both in one spelling (round 5), so an IPv6 visitor written long
      // in one header and short in the other still matches.
      const viewerIp = canonicalIp(viewer, { withPort: true });
      const xff = xffEntries(h);
      const expected = xff[xff.length - 1 - cloudfrontXffPosition(env)];
      if (viewerIp && expected && sameIp(expected, viewerIp)) return usable(viewerIp, 'cloudfront-viewer-address');
      return { ip: null, from: 'cloudfront-viewer-address', refused: 'viewer-not-xff-entry' };
    }
  }
  const forwardedFor = h.get('x-forwarded-for');
  if (forwardedFor) {
    const hopsSet = env.TRUSTED_PROXY_HOPS !== undefined && env.TRUSTED_PROXY_HOPS.trim() !== '';
    if (!hopsSet && viaCloudFront(h)) return { ip: null, from: 'x-forwarded-for', refused: 'cloudfront-edge' };
    const hops = forwardedFor
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    const skip = Math.max(0, Math.floor(Number(env.TRUSTED_PROXY_HOPS ?? '0')) || 0);
    const visitor = hops[hops.length - 1 - skip];
    if (visitor) return usable(canonicalIp(visitor), 'x-forwarded-for');
  }
  return { ip: null, from: 'none' };
}

function usable(ip: string | null, from: IpSource): Picked {
  if (!ip) return { ip: null, from };
  if (isSharedAddress(ip)) return { ip: null, from, refused: 'private' };
  return { ip, from };
}

function viaCloudFront(h: Headers): boolean {
  return h.has('x-amz-cf-id') || /cloudfront/i.test(h.get('via') ?? '');
}

/**
 * A private, loopback, link-local, carrier-NAT or unspecified address:
 * a proxy's or a network's, not one visitor's. Anything that isn't an
 * IP address at all counts as one too (nothing to key on).
 */
export function isSharedAddress(ip: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return true;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  const v6 = ip.toLowerCase();
  if (!/^[0-9a-f:.]+$/.test(v6) || !v6.includes(':')) return true;
  if (v6 === '::' || v6 === '::1') return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v6);
  if (mapped) return isSharedAddress(mapped[1]);
  return /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}

/** Kinds of result already logged (logClientIpShapeOnce). */
const loggedKinds = new Set<string>();

/**
 * The kind of result a request's address headers give, for the shape
 * log: the viewer address's family (IPv4 or IPv6) and whether it matched
 * the X-Forwarded-For entry CloudFront appended, or "no-viewer-address"
 * (round 5). Never an address.
 */
function shapeKind(viewerIp: string | null, viewerPresent: boolean, matched: boolean): string {
  if (!viewerPresent) return 'no-viewer-address';
  const family = ipFamily(viewerIp) ?? 'not-an-address';
  return `${family}-${matched ? 'matched' : 'not-matched'}`;
}

/**
 * Once per kind of result per server start (IPv4 or IPv6, matched or
 * not, or no viewer header; round 5), the shape of the address headers
 * this hosting sends (which headers, how many X-Forwarded-For entries,
 * which entry CloudFront-Viewer-Address matches, which one was picked),
 * to the server log only and without any address in it, so the choice
 * above can be checked after a deploy for IPv4 and IPv6 visitors alike.
 */
export function logClientIpShapeOnce(request: Request): void {
  try {
    const h = request.headers;
    const xff = xffEntries(h);
    const viewer = h.get('cloudfront-viewer-address');
    const viewerIp = viewer ? canonicalIp(viewer, { withPort: true }) : null;
    const at = viewerIp ? xff.map((x) => sameIp(x, viewerIp)).lastIndexOf(true) : -1;
    const position = cloudfrontXffPosition();
    const matched = at >= 0 && xff.length - 1 - at === position;
    const kind = shapeKind(viewerIp, !!viewer, matched);
    if (loggedKinds.has(kind)) return;
    loggedKinds.add(kind);
    const picked = pickClientIp(request);
    console.info('[client-ip] header shape (once per kind per server start):', JSON.stringify({
      kind,
      xForwardedForEntries: xff.length,
      xForwardedForShared: xff.map(isSharedAddress),
      cloudfrontViewerAddress: !!viewer,
      viewerAddressIsXffEntryFromRight: viewerIp ? (at >= 0 ? xff.length - 1 - at : null) : null,
      // The setting (CLOUDFRONT_XFF_POSITION) and whether the viewer
      // header matched the entry there: pin the setting from this line.
      expectedXffEntryFromRight: position,
      viewerMatchesExpectedEntry: viewer ? matched : null,
      xRealIp: h.has('x-real-ip'),
      xAmzCfId: h.has('x-amz-cf-id'),
      viaCloudFront: /cloudfront/i.test(h.get('via') ?? ''),
      picked: picked.ip ? picked.from : `unknown${picked.refused ? ` (${picked.refused})` : ''}`,
    }));
  } catch {
    // Diagnostics only.
  }
}

/** Test-only: log the header shape again on the next request. */
export function __resetClientIpLogForTests() {
  loggedKinds.clear();
}

/** How many times the per-visitor limit the shared "unknown" bucket allows. */
export const UNKNOWN_VISITOR_FACTOR = 10;

/**
 * A per-visitor limit: counted under `${prefix}:${address}`, or, when the
 * address is "unknown" (no trustworthy, per-visitor address; see
 * getClientIp), in one bucket per route shared by every such request,
 * with ten times the limit (per server). Generous enough that real
 * visitors behind an unknown address rarely meet it, and still a limit:
 * a script that forges or hides its address can't read the database
 * without bound (round 4, M-1).
 */
export function checkClientRateLimit(prefix: string, request: Request, opts: RateLimitOptions): RateLimitResult {
  logClientIpShapeOnce(request);
  const ip = getClientIp(request);
  if (ip === 'unknown') return checkRateLimit(`${prefix}:unknown`, { limit: opts.limit * UNKNOWN_VISITOR_FACTOR, windowMs: opts.windowMs });
  return checkRateLimit(`${prefix}:${ip}`, opts);
}

/**
 * Standard 429 response with the headers clients expect (RFC 6585 +
 * draft-ietf-httpapi-ratelimit-headers). Callers just `return` this.
 */
export function rateLimitResponse(result: RateLimitResult): NextResponse {
  const retryAfterSec = Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));
  return NextResponse.json(
    {
      error: t('rateLimitExceeded'),
      retry_after_seconds: retryAfterSec,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(Math.ceil(result.reset / 1000)),
      },
    },
  );
}

/** Preconfigured budgets, tweak here not at call sites. */
export const RATE_LIMITS = {
  /** Individual message send. 60/min per user = one per second
   *  sustained, comfortable for a live human typing. */
  send: { limit: 60, windowMs: 60_000 },
  /** Broadcast dispatch. NOT one call per campaign: the wizard fans a
   *  campaign out over `/api/whatsapp/broadcast` in batches of 10
   *  recipients, roughly one call every 1–2 s, so a 1 000-recipient
   *  send is ~100 calls over several minutes. This bucket was 5/min on
   *  the assumption of one call per campaign, which meant everything
   *  past the first ~50 recipients came back 429 and was recorded as a
   *  failed recipient (issue #472). 60/min per user carries the wizard's
   *  pacing with headroom while still bounding a script in a loop;
   *  Meta's own per-number limits remain the real throughput ceiling. */
  broadcast: { limit: 60, windowMs: 60_000 },
  /** Reaction add/swap/remove. More permissive than send — users
   *  fidget with reactions and a single "swap" is actually two calls
   *  (remove + add) under the hood. */
  react: { limit: 120, windowMs: 60_000 },
  /** Presigned upload URLs (`/api/storage/uploads`). One per attached
   *  file; 60/min covers a burst of attachments while bounding a script
   *  minting URLs in a loop. */
  storageUpload: { limit: 60, windowMs: 60_000 },
  /** Invitation peek (public, per-IP). 30/min lets a forwarded link
   *  retry a handful of times under flaky connectivity without
   *  enabling brute-force token enumeration. With 256-bit tokens the
   *  enumeration risk is theoretical; this is belt-and-braces. */
  invitationPeek: { limit: 30, windowMs: 60_000 },
  /** Public weekly check-in page (`/api/checkin/*`, per IP). A client
   *  answering nine questions and uploading three photos makes a few
   *  dozen calls; 120/min leaves room for retries on a poor connection
   *  while bounding token guessing (256-bit tokens make it theoretical). */
  checkinPublic: { limit: 120, windowMs: 60_000 },
  /** Public website form (`/api/forms/*`, lead source "Website"), per
   *  visitor IP across every form (a script can't get a fresh budget by
   *  trying other form keys). A person sends a form once or twice;
   *  10/min allows a retry or a family sharing one connection while
   *  stopping a script filling the board with cards. The database also
   *  caps new contacts per account per hour (website_form_take_slot). */
  websiteForm: { limit: 10, windowMs: 60_000 },
  /** One real form from every IP together (counted only for keys that
   *  exist): bounds a spread-out flood on one account. 60/min is far
   *  above a coach's real form traffic. */
  websiteFormKey: { limit: 60, windowMs: 60_000 },
  /** Invitation redeem (authed, per-IP+user). Tighter than peek —
   *  successful redemption mutates two profiles and an invite row, so
   *  the abuse surface is "spam join attempts." */
  invitationRedeem: { limit: 10, windowMs: 60_000 },
  /** Admin-only account / member-management actions: create/revoke
   *  invitation, rename account, change member role, remove member,
   *  transfer ownership. 30/min per user is comfortably above any
   *  realistic legitimate use (the Members tab is a clicks-only UI)
   *  while still bounding accidental abuse from a script run in a
   *  loop or a compromised admin session spamming role flips. */
  adminAction: { limit: 30, windowMs: 60_000 },
  /** Public REST API (`/api/v1/*`), keyed per API key. 120/min ≈ 2
   *  req/s sustained — comfortable for a polling integration or an
   *  automation firing on inbound events, while bounding a runaway
   *  script. Like every bucket here it's per-process; a multi-
   *  instance deploy needs the Redis swap described at the top of
   *  this file (the per-key call sites don't change). */
  publicApi: { limit: 120, windowMs: 60_000 },
  /** AI draft-reply generation, per user. 20/min is generous for an
   *  agent clicking "Draft with AI" while working a thread, and bounds
   *  spend on the account's own LLM key against an accidental
   *  hold-down / script. */
  aiDraft: { limit: 20, windowMs: 60_000 },
  /** AI draft-reply generation, per account. Caps the WHOLE team's
   *  draws on the one shared BYO provider key — without this, N agents
   *  each under their per-user limit could still stampede the account's
   *  key past the provider's own rate limit. 60/min ≈ three busy agents
   *  drafting flat-out. */
  aiDraftAccount: { limit: 60, windowMs: 60_000 },
  /** AI auto-reply generation, per account. The per-conversation cap
   *  (`auto_reply_max_per_conversation`) bounds one thread; this bounds
   *  the whole account across threads, so a burst of inbound from many
   *  customers at once can't run the BYO key past the provider's limit
   *  or the owner's budget. 30/min is generous for organic inbound while
   *  capping a stampede; excess inbounds simply don't get an auto-reply
   *  (they still land in the inbox for a human). */
  aiAutoReplyAccount: { limit: 30, windowMs: 60_000 },
  whatsappAdmin: { limit: 30, windowMs: 60_000 },
  whatsappHealth: { limit: 30, windowMs: 60_000 },
  whatsappMedia: { limit: 240, windowMs: 60_000 },
  automationTrigger: { limit: 30, windowMs: 60_000 },
} as const;

/** Test-only helper. Clears the in-memory state so unit tests don't
 *  leak buckets across files. Not wired up in production code. */
export function __resetRateLimitForTests() {
  buckets.clear();
  callsSinceSweep = 0;
}
