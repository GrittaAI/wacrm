import { gzipSync } from 'node:zlib'
import { NextResponse } from 'next/server'
import { checkCronAuth } from '@/lib/cron/auth'
import { createSystemDataClient } from '@/lib/data/server'
import { newObjectKey, putObject, stableObjectId } from '@/server/platform/storage'

// ============================================================
// GET or POST /api/audit/archive  (scheduled daily; same secret as the
// other crons)
//
// Moves activity log entries older than 12 months out of the database
// into the account's own S3 prefix (<account>/audit-archive/<id>.gz,
// gzip-compressed JSON lines),
// then removes them from the database through
// archive_audit_log_delete(), the only path allowed to delete entries.
// The file is written before anything is deleted, and each file's name
// is derived from the entries it holds, so a retried run rewrites the
// same file instead of losing or doubling entries.
//
// Bounded per run (BATCH entries per account, MAX_BATCHES in all); run
// it daily and it catches up on its own. Only the owner can download
// the files (see /api/storage/files).
// ============================================================

export const maxDuration = 300

const BATCH = 2000
const MAX_BATCHES = 25

interface Row {
  id: number | string
  account_id: string
  [k: string]: unknown
}

export async function GET(request: Request) {
  return archive(request)
}

export async function POST(request: Request) {
  return archive(request)
}

async function archive(request: Request) {
  const auth = checkCronAuth(request)
  if (auth === 'unconfigured') {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (auth === 'unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = createSystemDataClient()
  const cutoff = new Date()
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 12)
  cutoff.setUTCDate(cutoff.getUTCDate() - 1) // a day's margin past 12 months
  const before = cutoff.toISOString()

  let archived = 0
  let files = 0
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const { data: first, error: findErr } = await db
      .from('audit_log')
      .select('account_id')
      .lt('occurred_at', before)
      .order('id', { ascending: true })
      .limit(1)
    if (findErr) {
      console.error('[audit-archive] scan failed:', findErr.message)
      return NextResponse.json({ error: findErr.message, archived, files }, { status: 500 })
    }
    const accountId = (first?.[0] as { account_id?: string } | undefined)?.account_id
    if (!accountId) break

    const { data, error } = await db
      .from('audit_log')
      .select('*')
      .eq('account_id', accountId)
      .lt('occurred_at', before)
      .order('id', { ascending: true })
      .limit(BATCH)
    if (error) {
      console.error('[audit-archive] read failed:', error.message)
      return NextResponse.json({ error: error.message, archived, files }, { status: 500 })
    }
    const rows = (data ?? []) as Row[]
    if (rows.length === 0) break
    const minId = String(rows[0].id)
    const maxId = String(rows[rows.length - 1].id)

    const body = gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    const key = newObjectKey(accountId, 'audit-archive', {
      id: stableObjectId('audit-archive', accountId, minId, maxId),
      ext: 'gz', // gzip-compressed JSON lines
    })
    try {
      await putObject({ accountId, key, body, contentType: 'application/gzip' })
    } catch (err) {
      console.error('[audit-archive] upload failed:', err)
      return NextResponse.json({ error: 'upload failed', archived, files }, { status: 500 })
    }
    files += 1

    const { data: removed, error: delErr } = await db.rpc('archive_audit_log_delete', {
      p_account: accountId,
      p_before: before,
      p_max_id: Number(maxId),
    })
    if (delErr) {
      console.error('[audit-archive] delete failed:', delErr.message)
      return NextResponse.json({ error: delErr.message, archived, files }, { status: 500 })
    }
    archived += Number(removed ?? 0)
  }

  return NextResponse.json({ ok: true, archived, files })
}
