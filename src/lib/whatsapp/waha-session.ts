// ============================================================
// WAHA session state for an account, plus keeping whatsapp_config's
// `status` / `waha_phone` in step with it.
//
// whatsapp_config.status is what the rest of the app reads (inbox
// banner, settings overview): 'connected' exactly when the WAHA session
// is WORKING, i.e. the QR has been scanned and the phone is linked.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  getWahaQrDataUrl,
  getWahaSession,
  phoneFromWahaChatId,
  type WahaConnection,
  type WahaSessionStatus,
} from '@/lib/whatsapp/waha-api'
import type { WhatsAppConfigLike } from '@/lib/whatsapp/provider'

export interface WahaState {
  /** WAHA's session status, or MISSING when the session doesn't exist. */
  status: WahaSessionStatus | 'MISSING'
  /** Linked phone number (digits), once WORKING. */
  phone: string | null
  pushName: string | null
  /** PNG data URL to scan, only while status is SCAN_QR_CODE. */
  qr: string | null
}

export function wahaConnectionFromConfig(
  config: WhatsAppConfigLike,
  apiKey?: string
): WahaConnection {
  if (!config.waha_base_url || !config.waha_session) {
    throw new Error('WAHA URL or session missing from the saved config')
  }
  return {
    baseUrl: config.waha_base_url,
    apiKey: apiKey ?? (config.access_token ? decrypt(config.access_token) : ''),
    session: config.waha_session,
  }
}

/** Read the live session state from WAHA (and the QR when one is waiting). */
export async function readWahaState(
  conn: WahaConnection,
  opts: { includeQr?: boolean } = {}
): Promise<WahaState> {
  const info = await getWahaSession(conn)
  if (!info) return { status: 'MISSING', phone: null, pushName: null, qr: null }
  let qr: string | null = null
  if (opts.includeQr && info.status === 'SCAN_QR_CODE') {
    try {
      qr = await getWahaQrDataUrl(conn)
    } catch {
      qr = null // the QR rotates; the next poll gets a fresh one
    }
  }
  return {
    status: info.status,
    phone: phoneFromWahaChatId(info.me?.id),
    pushName: info.me?.pushName ?? null,
    qr,
  }
}

/**
 * Write the session's connection state onto the account's row. Only
 * touches columns that changed meaning-wise; safe to call on every poll.
 */
export async function syncWahaStatus(
  db: SupabaseClient,
  accountId: string,
  state: Pick<WahaState, 'status' | 'phone'>
): Promise<void> {
  const connected = state.status === 'WORKING'
  const patch: Record<string, unknown> = {
    status: connected ? 'connected' : 'disconnected',
    updated_at: new Date().toISOString(),
  }
  if (connected) {
    patch.connected_at = new Date().toISOString()
    if (state.phone) patch.waha_phone = state.phone
  }
  const { error } = await db
    .from('whatsapp_config')
    .update(patch)
    .eq('account_id', accountId)
    .eq('provider', 'waha')
  if (error) console.warn('[waha] status sync failed:', error.message)
}
