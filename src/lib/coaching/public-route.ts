import { NextResponse } from 'next/server';

import { checkRateLimit, getClientIp, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/** Per-IP limit shared by the public check-in routes; null when allowed. */
export function limitPublicCheckin(request: Request): NextResponse | null {
  const limit = checkRateLimit(`checkin-public:${getClientIp(request)}`, RATE_LIMITS.checkinPublic);
  return limit.success ? null : rateLimitResponse(limit);
}

export function linkGone() {
  // One answer for a wrong, expired or finished link: nothing to probe.
  return NextResponse.json({ error: 'This check-in link is no longer valid', code: 'gone' }, { status: 404 });
}

/** The public pages must never be cached by a proxy or the browser. */
export const NO_STORE = { 'Cache-Control': 'no-store' } as const;
