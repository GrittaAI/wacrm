import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { hasMinRole } from '@/lib/auth/roles'
import { WAHA_ROUTING_PREFIX, providerOf } from '@/lib/whatsapp/provider'
import { WAHA_DISABLED_MESSAGE, isWahaEnabled } from '@/lib/whatsapp/waha-enabled'
import {
  WahaApiError,
  assertWahaHostAllowed,
  logoutWahaSession,
  normalizeWahaBaseUrl,
  restartWahaSession,
  upsertWahaSession,
} from '@/lib/whatsapp/waha-api'
import {
  readWahaState,
  syncWahaStatus,
  wahaConnectionFromConfig,
} from '@/lib/whatsapp/waha-session'

// ============================================================
// /api/whatsapp/waha — connect an account to a WAHA server.
//
//   GET    current WAHA settings + live session state (+ QR for admins)
//   POST   save settings, (re)configure the WAHA session's webhook and
//          start it. Switches the account's provider to WAHA.
//   PATCH  { action: 'restart' | 'logout' } on the session
//
// Removing the config entirely is DELETE /api/whatsapp/config, shared
// with the Meta provider.
// ============================================================

const SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/

function webhookUrlFor(base: string, routingKey: string): string {
  return `${base.replace(/\/+$/, '')}/api/waha/webhook/${routingKey}`
}

function errorResponse(err: unknown) {
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return toErrorResponse(err)
  }
  if (err instanceof WahaApiError) {
    return NextResponse.json({ error: err.message }, { status: err.httpStatus === 401 ? 400 : 502 })
  }
  console.error('[whatsapp/waha]', err)
  return NextResponse.json(
    { error: err instanceof Error ? err.message : 'Internal server error' },
    { status: 500 }
  )
}

async function loadConfig(
  supabase: Awaited<ReturnType<typeof getCurrentAccount>>['supabase'],
  accountId: string
) {
  const { data, error } = await supabase
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

export async function GET() {
  try {
    const { supabase, accountId, role } = await getCurrentAccount()
    const config = await loadConfig(supabase, accountId)
    if (!config || providerOf(config) !== 'waha') {
      return NextResponse.json({ configured: false })
    }
    const isAdmin = hasMinRole(role, 'admin')
    const base = {
      configured: true,
      base_url: config.waha_base_url,
      session: config.waha_session,
      phone: config.waha_phone ?? null,
      has_api_key: Boolean(config.access_token && decrypt(config.access_token)),
    }
    try {
      const state = await readWahaState(wahaConnectionFromConfig(config), {
        includeQr: isAdmin,
      })
      await syncWahaStatus(supabase, accountId, state)
      return NextResponse.json({ ...base, state })
    } catch (err) {
      return NextResponse.json({
        ...base,
        state: null,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(request: Request) {
  // Setting up or switching to WAHA is refused where it's turned off.
  if (!isWahaEnabled()) {
    return NextResponse.json({ error: WAHA_DISABLED_MESSAGE }, { status: 403 })
  }
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      base_url?: string
      api_key?: string
      session?: string
      webhook_base_url?: string
    }

    let baseUrl: string
    try {
      baseUrl = normalizeWahaBaseUrl(body.base_url ?? '')
      assertWahaHostAllowed(baseUrl)
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message, field: 'base_url' }, { status: 400 })
    }
    const session = (body.session ?? 'default').trim() || 'default'
    if (!SESSION_RE.test(session)) {
      return NextResponse.json(
        { error: 'Session name may only use letters, digits, - and _ (max 64).', field: 'session' },
        { status: 400 }
      )
    }

    // Where WAHA should POST events. Defaults to this request's origin;
    // override when WAHA reaches wacrm by another address (Docker:
    // http://host.docker.internal:3001).
    let webhookBase: string
    try {
      webhookBase = normalizeWahaBaseUrl(
        body.webhook_base_url?.trim() ||
          process.env.NEXT_PUBLIC_SITE_URL ||
          new URL(request.url).origin
      )
    } catch (e) {
      return NextResponse.json(
        { error: `Webhook URL: ${(e as Error).message}`, field: 'webhook_base_url' },
        { status: 400 }
      )
    }

    const existing = await loadConfig(supabase, accountId)
    const wasWaha = existing && providerOf(existing) === 'waha'

    // Keep the routing key and HMAC key across re-saves so the webhook
    // URL WAHA already has stays valid.
    const routingKey =
      wasWaha && existing.phone_number_id
        ? existing.phone_number_id
        : `${WAHA_ROUTING_PREFIX}${crypto.randomBytes(16).toString('hex')}`
    const hmacKey =
      wasWaha && existing.waha_webhook_secret
        ? decrypt(existing.waha_webhook_secret)
        : crypto.randomBytes(32).toString('hex')
    // Blank API key on a re-save keeps the stored one.
    const apiKey =
      body.api_key !== undefined && body.api_key !== ''
        ? body.api_key.trim()
        : wasWaha && existing.access_token
          ? decrypt(existing.access_token)
          : ''

    const conn = { baseUrl, apiKey, session }
    const webhookUrl = webhookUrlFor(webhookBase, routingKey)
    await upsertWahaSession({ ...conn, webhookUrl, hmacKey })
    const state = await readWahaState(conn, { includeQr: true })

    const row = {
      provider: 'waha',
      phone_number_id: routingKey,
      access_token: encrypt(apiKey),
      waha_base_url: baseUrl,
      waha_session: session,
      waha_webhook_secret: encrypt(hmacKey),
      waha_phone: state.phone,
      // Meta-only columns don't apply to WAHA.
      waba_id: null,
      verify_token: null,
      registered_at: null,
      subscribed_apps_at: null,
      last_registration_error: null,
      status: state.status === 'WORKING' ? 'connected' : 'disconnected',
      connected_at: state.status === 'WORKING' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }

    const { error: writeError } = existing
      ? await supabase.from('whatsapp_config').update(row).eq('account_id', accountId)
      : await supabase
          .from('whatsapp_config')
          .insert({ account_id: accountId, user_id: userId, ...row })
    if (writeError) {
      console.error('[whatsapp/waha] save failed:', writeError.message)
      return NextResponse.json({ error: 'Could not save the WAHA settings.' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      webhook_url: webhookUrl,
      state,
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { action } = (await request.json().catch(() => ({}))) as { action?: string }
    if (action !== 'restart' && action !== 'logout') {
      return NextResponse.json({ error: "action must be 'restart' or 'logout'" }, { status: 400 })
    }
    const config = await loadConfig(supabase, accountId)
    if (!config || providerOf(config) !== 'waha') {
      return NextResponse.json({ error: 'WAHA is not configured for this account.' }, { status: 400 })
    }
    const conn = wahaConnectionFromConfig(config)
    if (action === 'logout') await logoutWahaSession(conn)
    else await restartWahaSession(conn)

    const state = await readWahaState(conn, { includeQr: true })
    await syncWahaStatus(supabase, accountId, state)
    return NextResponse.json({ success: true, state })
  } catch (err) {
    return errorResponse(err)
  }
}
