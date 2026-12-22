import { NextResponse } from 'next/server'
import { checkCronAuth } from '@/lib/cron/auth'
import { createSystemDataClient } from '@/lib/data/server'
import { flushNotifications } from '@/lib/notifications/team'
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
} from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { runCoachingCron } from '@/lib/coaching/service'
import { whatsappMessenger } from '@/lib/coaching/whatsapp-messenger'
import { appOrigin } from '@/lib/coaching/origin'

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires the shared
 * secret in `x-cron-secret` or `Authorization: Bearer` (see
 * src/lib/cron/auth.ts and docs/scheduled-jobs.md).
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const auth = checkCronAuth(request)
  if (auth === 'unconfigured') {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (auth === 'unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Close out wait_for_reply runs whose 24h reply window lapsed. The
  // webhook already refuses to resume them; this just settles their
  // status and explains the outcome on the log.
  // Safety net: deliver any notification no request flushed (a write
  // path that doesn't flush, or a flush that failed). Rows past
  // FLUSH_MAX_AGE_MS are only marked delivered.
  await flushNotifications(createSystemDataClient())

  const expired = await expireAwaitingReplies()
  const requeued = await requeueStalledExecutions()

  // Coaching: send each client's weekly check-in link when it's due,
  // and the one evening reminder. Its own failure must not stop the
  // automations below, so it reports an error instead of throwing.
  let coaching: { sent: number; failed: number; reminded: number } | { error: string }
  try {
    const system = createSystemDataClient()
    coaching = await runCoachingCron({
      system,
      messenger: whatsappMessenger(system),
      origin: appOrigin(request),
    })
  } catch (err) {
    console.error('[cron] coaching failed:', err)
    coaching = { error: 'coaching cron failed' }
  }

  const admin = createSystemDataClient()
  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message, coaching }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ processed: 0, expired, requeued, coaching })

  let processed = 0
  for (const row of due) {
    if (!(await claimPendingExecution(row.id as string))) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      parked_step_id: (row.parked_step_id as string | null) ?? null,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, expired, requeued, coaching })
}

// Same job over POST, for schedulers that only send a request body
// (EventBridge API destinations can be switched to POST: infra prop
// `cronHttpMethod`, see docs/aws.md).
export const POST = GET
