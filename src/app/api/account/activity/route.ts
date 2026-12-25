import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { canExportActivityLog } from '@/lib/auth/permissions'
import { logAuditEvent } from '@/lib/audit/log-event'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { activityCsv, type ActivityEntry } from '@/lib/audit/activity'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// ============================================================
// GET /api/account/activity  (owner or admin)
//
// The account's activity log, newest first, 50 at a time. Who sees what
// is decided by the database: the owner sees every entry, admins see
// all but the owner-only ones (WhatsApp, AI key, API keys, account,
// refused attempts). Nobody can change or delete an entry.
//
// Filters: actor (user id), category, action, q (text in the record's
// name), from / to (ISO dates, `to` inclusive of that day), before (id,
// for the next page). `format=csv` downloads up to 5,000 matching
// entries; only the owner may, and the download is itself logged.
// ============================================================

const PAGE = 50
const CSV_MAX = 5000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WORD_RE = /^[a-z_]{1,40}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const url = new URL(request.url)
    const p = url.searchParams
    const csv = p.get('format') === 'csv'
    if (csv) {
      if (!canExportActivityLog(ctx.role)) {
        await logAuditEvent({
          userId: ctx.userId,
          accountId: ctx.accountId,
          action: 'access_denied',
          category: 'security',
          changes: { tried: 'download the activity log' },
          ownerOnly: true,
        })
        return NextResponse.json({ error: t('activity.exportOwnerOnly') }, { status: 403 })
      }
      const limit = checkRateLimit(`activity-export:${ctx.userId}`, RATE_LIMITS.adminAction)
      if (!limit.success) return rateLimitResponse(limit)
    }

    let query = ctx.supabase
      .from('audit_log')
      .select(
        'id, occurred_at, actor_user_id, actor_name, actor_role, action, category, record_table, record_id, record_label, changes, ip, user_agent, owner_only, actor_kind, actor_label',
      )
      .eq('account_id', ctx.accountId)

    const actor = p.get('actor')
    if (actor) {
      if (!UUID_RE.test(actor)) return bad()
      query = query.eq('actor_user_id', actor)
    }
    const category = p.get('category')
    if (category) {
      if (!WORD_RE.test(category)) return bad()
      query = query.eq('category', category)
    }
    const action = p.get('action')
    if (action) {
      if (!WORD_RE.test(action)) return bad()
      query = query.eq('action', action)
    }
    const q = p.get('q')?.trim()
    if (q) {
      if (q.length > 100) return bad()
      query = query.ilike('record_label', `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)
    }
    const from = p.get('from')
    if (from) {
      if (!DATE_RE.test(from)) return bad()
      query = query.gte('occurred_at', `${from}T00:00:00Z`)
    }
    const to = p.get('to')
    if (to) {
      if (!DATE_RE.test(to)) return bad()
      const next = new Date(`${to}T00:00:00Z`)
      if (Number.isNaN(next.getTime())) return bad()
      next.setUTCDate(next.getUTCDate() + 1)
      query = query.lt('occurred_at', next.toISOString())
    }
    const before = p.get('before')
    if (before && !csv) {
      if (!/^\d{1,18}$/.test(before)) return bad()
      query = query.lt('id', Number(before))
    }

    const { data, error } = await query
      .order('id', { ascending: false })
      .limit(csv ? CSV_MAX : PAGE + 1)
    if (error) {
      console.error('[account/activity] load failed:', error.message)
      return NextResponse.json({ error: t('activity.loadFailed') }, { status: 500 })
    }
    const rows = (data ?? []) as ActivityEntry[]

    if (csv) {
      await logAuditEvent({
        userId: ctx.userId,
        accountId: ctx.accountId,
        action: 'exported',
        category: 'security',
        recordLabel: 'Activity log',
        changes: { rows: rows.length, filters: Object.fromEntries(p.entries()) },
        ownerOnly: true,
      })
      const stamp = new Date().toISOString().slice(0, 10)
      return new NextResponse(activityCsv(rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="activity-log-${stamp}.csv"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const hasMore = rows.length > PAGE
    const entries = hasMore ? rows.slice(0, PAGE) : rows
    // Device details are for the owner, like the refused attempts.
    const shaped = ctx.role === 'owner' ? entries : entries.map((e) => ({ ...e, ip: null, user_agent: null }))
    return NextResponse.json({
      entries: shaped,
      next_before: hasMore ? String(entries[entries.length - 1].id) : null,
      can_export: canExportActivityLog(ctx.role),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

function bad() {
  return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
}
