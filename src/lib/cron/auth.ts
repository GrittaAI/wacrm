import { timingSafeEqual } from 'node:crypto'

/**
 * Shared auth for the scheduled endpoints (/api/automations/cron,
 * /api/flows/cron).
 *
 * Two ways to present the secret, so any scheduler works:
 *   - `x-cron-secret: <secret>` (external pingers, Docker cron)
 *   - `Authorization: Bearer <secret>` — what Vercel Cron sends, using
 *     the project's `CRON_SECRET` environment variable.
 *
 * The expected secret is `AUTOMATION_CRON_SECRET`, or `CRON_SECRET`
 * when only that one is set (Vercel's name for it). Either header may
 * carry either value.
 *
 * Returns 'unconfigured' when no secret is set (callers answer 503),
 * 'unauthorized' on a mismatch, 'ok' otherwise.
 */
export type CronAuthResult = 'ok' | 'unauthorized' | 'unconfigured'

export function checkCronAuth(
  request: Request,
  env: Record<string, string | undefined> = process.env
): CronAuthResult {
  const expected = [env.AUTOMATION_CRON_SECRET, env.CRON_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.length > 0
  )
  if (expected.length === 0) return 'unconfigured'

  const presented: string[] = []
  const header = request.headers.get('x-cron-secret')
  if (header) presented.push(header)
  const auth = request.headers.get('authorization')
  if (auth && /^Bearer\s+/i.test(auth)) presented.push(auth.replace(/^Bearer\s+/i, ''))
  if (presented.length === 0) return 'unauthorized'

  let ok = false
  for (const p of presented) {
    for (const e of expected) {
      if (safeEqual(p, e)) ok = true
    }
  }
  return ok ? 'ok' : 'unauthorized'
}

// Constant-time compare. The length pre-check is required by
// timingSafeEqual and leaks only the length.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}
