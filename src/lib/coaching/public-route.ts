import { NextResponse } from 'next/server';

import { checkClientRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

/**
 * Per-visitor limit shared by the public check-in routes; null when
 * allowed. When the hosting gives no per-visitor address (getClientIp)
 * such requests share one bucket with ten times the limit; the links'
 * 256-bit tokens are the guard against guessing either way.
 */
export function limitPublicCheckin(request: Request): NextResponse | null {
  const limit = checkClientRateLimit('checkin-public', request, RATE_LIMITS.checkinPublic);
  return limit.success ? null : rateLimitResponse(limit);
}

export function linkGone() {
  // One answer for a wrong, expired or finished link: nothing to probe.
  return NextResponse.json({ error: 'This check-in link is no longer valid', code: 'gone' }, { status: 404 });
}

/** The public pages must never be cached by a proxy or the browser. */
export const NO_STORE = { 'Cache-Control': 'no-store' } as const;
