import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { verifyWahaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { isWahaRoutingKey } from '@/lib/whatsapp/provider'
import { processWebhook } from '@/lib/whatsapp/inbound/process-webhook'
import {
  translateWahaEvent,
  type WahaWebhookEvent,
} from '@/lib/whatsapp/inbound/waha-translate'
import {
  findPendingInteractive,
  matchInteractiveReply,
} from '@/lib/whatsapp/inbound/waha-interactive'
import { getWahaGroupName, resolveWahaLid, type WahaConnection } from '@/lib/whatsapp/waha-api'
import { syncWahaStatus } from '@/lib/whatsapp/waha-session'

// ============================================================
// POST /api/waha/webhook/<routing key>
//
// Receives WAHA events for ONE account. The path segment is the
// account's routing key (whatsapp_config.phone_number_id of its WAHA
// row); wacrm registers this URL on the WAHA session when the admin
// saves Settings → WhatsApp, together with a per-account HMAC key.
//
// Flow: verify the HMAC-SHA512 signature → ack 200 → in after():
// translate the event into Meta's webhook shape and run the shared
// inbound pipeline (see src/lib/whatsapp/inbound/process-webhook.ts).
// ============================================================

export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ key: string }> }
) {
  const { key } = await params
  // Same answer for a malformed and an unknown key: don't confirm
  // which routing keys exist.
  if (!isWahaRoutingKey(key)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, provider, phone_number_id, access_token, waha_base_url, waha_session, waha_webhook_secret')
    .eq('phone_number_id', key)
    .eq('provider', 'waha')
    .maybeSingle()
  if (error) {
    console.error('[waha webhook] config lookup failed:', error.message)
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 })
  }
  if (!config) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  let secret: string | null = null
  try {
    secret = config.waha_webhook_secret ? decrypt(config.waha_webhook_secret) : null
  } catch {
    secret = null
  }
  if (!verifyWahaWebhookSignature(rawBody, request.headers.get('x-webhook-hmac'), secret)) {
    console.warn('[waha webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let evt: WahaWebhookEvent
  try {
    evt = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // A different session pointed at this URL — ignore rather than
  // attribute its messages to this account.
  if (evt.session && evt.session !== config.waha_session) {
    return NextResponse.json({ status: 'ignored' }, { status: 200 })
  }

  after(async () => {
    try {
      const db = supabaseAdmin()

      if (evt.event === 'session.status') {
        const status = (evt.payload as { status?: string } | null)?.status
        if (status) {
          const phoneMatch = /^(\d{5,20})@/.exec(evt.me?.id ?? '')
          await syncWahaStatus(db, config.account_id, {
            status: status as never,
            phone: phoneMatch ? phoneMatch[1] : null,
          })
        }
        return
      }

      const conn = {
        baseUrl: config.waha_base_url as string,
        apiKey: config.access_token ? decrypt(config.access_token) : '',
        session: config.waha_session as string,
      }
      const body = await translateWahaEvent(evt, {
        routingKey: config.phone_number_id,
        baseUrl: conn.baseUrl,
        resolveLid: (lid) => resolveWahaLid({ ...conn, lid }),
        resolveGroupName: (groupId) => groupName(db, config.account_id, conn, groupId),
        matchInteractive: async (phone, text) =>
          matchInteractiveReply(
            await findPendingInteractive(db, config.account_id, phone),
            text
          ),
      })
      if (body) await processWebhook(body)
    } catch (err) {
      console.error('[waha webhook] processing failed:', err)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

/**
 * A group's display name: the stored contact's (so a rename in wacrm
 * sticks and WAHA isn't asked on every message), else WAHA's subject.
 */
async function groupName(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  conn: WahaConnection,
  groupId: string
): Promise<string | null> {
  const { data } = await db
    .from('contacts')
    .select('name')
    .eq('account_id', accountId)
    .eq('wa_user_id', groupId)
    .maybeSingle()
  if (data?.name) return data.name as string
  return getWahaGroupName({ ...conn, groupId })
}
