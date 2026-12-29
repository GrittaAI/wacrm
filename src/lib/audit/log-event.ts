import 'server-only'
import { headers } from 'next/headers'
import { createSystemDataClient } from '@/server/data'

// ============================================================
// Activity log entries for things that aren't a row change: signing
// in, downloading the log, a refused attempt. Row changes (a contact
// edited, a role changed, WhatsApp linked...) are written by database
// triggers (migration 070), so they can't be skipped by any code path.
//
// Best effort: a failure here is logged to the server console and never
// breaks the action being recorded.
// ============================================================

export type AuditEventAction = 'signed_in' | 'exported' | 'access_denied' | 'create' | 'delete'

export interface AuditEvent {
  userId: string
  /** Defaults to the user's own account. */
  accountId?: string
  action: AuditEventAction
  category: 'security' | 'activity' | 'settings'
  recordLabel?: string | null
  changes?: Record<string, unknown>
  /** Only the owner can read the entry. */
  ownerOnly?: boolean
}

async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers()
    const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim()
    return {
      ip: (forwarded || h.get('x-real-ip') || '').slice(0, 64) || null,
      userAgent: (h.get('user-agent') ?? '').slice(0, 300) || null,
    }
  } catch {
    return { ip: null, userAgent: null }
  }
}

export async function logAuditEvent(event: AuditEvent): Promise<void> {
  try {
    const db = createSystemDataClient()
    const { data: profile } = await db
      .from('profiles')
      .select('account_id, full_name, account_role')
      .eq('user_id', event.userId)
      .maybeSingle()
    const accountId = event.accountId ?? profile?.account_id
    if (!accountId) return
    const { ip, userAgent } = await requestMeta()
    const { error } = await db.from('audit_log').insert({
      account_id: accountId,
      actor_user_id: event.userId,
      actor_name: profile?.full_name ?? null,
      actor_role: profile?.account_role ?? null,
      action: event.action,
      category: event.category,
      record_label: event.recordLabel ?? null,
      changes: event.changes ?? {},
      ip,
      user_agent: userAgent,
      owner_only: event.ownerOnly ?? false,
    })
    if (error) console.error('[audit] could not write entry:', error.message)
  } catch (err) {
    console.error('[audit] could not write entry:', err)
  }
}
