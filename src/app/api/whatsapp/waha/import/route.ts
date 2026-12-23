import { connectorNeutral } from '@/lib/whatsapp/connector-wording'
import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse, UnauthorizedError, ForbiddenError } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { providerOf } from '@/lib/whatsapp/provider'
import { WAHA_DISABLED_MESSAGE, isWahaEnabled } from '@/lib/whatsapp/waha-enabled'
import { wahaConnectionFromConfig } from '@/lib/whatsapp/waha-session'
import { importWahaHistory } from '@/lib/whatsapp/inbound/waha-import'

// ============================================================
// POST /api/whatsapp/waha/import — import recent chats from the
// linked phone (owner only). Runs after the response: the reply says
// the import started, and chats appear in the inbox as they're stored.
// ============================================================

export const maxDuration = 300

export async function POST() {
  if (!isWahaEnabled()) {
    return NextResponse.json({ error: WAHA_DISABLED_MESSAGE }, { status: 403 })
  }
  try {
    const { supabase, accountId, userId } = await requireRole('owner')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config, error } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!config || providerOf(config) !== 'waha') {
      return NextResponse.json({ error: 'No WhatsApp number is linked to this account yet.' }, { status: 400 })
    }
    if (config.status !== 'connected') {
      return NextResponse.json({ error: 'Link the phone first: WhatsApp is not connected.' }, { status: 400 })
    }

    const conn = wahaConnectionFromConfig(config)
    after(async () => {
      try {
        const result = await importWahaHistory({
          conn,
          routingKey: config.phone_number_id,
          ownPhone: config.waha_phone ?? null,
        })
        console.info('[waha import] done:', result)
      } catch (err) {
        console.error('[waha import] failed:', (err as { upstream?: unknown })?.upstream ?? err)
      }
    })
    return NextResponse.json({ started: true }, { status: 202 })
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) return toErrorResponse(err)
    console.error('[whatsapp/waha/import]', err)
    return NextResponse.json(
      { error: err instanceof Error ? connectorNeutral(err.message) : 'Internal server error' },
      { status: 500 }
    )
  }
}
