import crypto from 'node:crypto'
import { connectorNeutral } from '@/lib/whatsapp/connector-wording'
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
import { WAHA_ROUTING_PREFIX, providerOf } from '@/lib/whatsapp/provider'
import { WAHA_DISABLED_MESSAGE, isWahaEnabled } from '@/lib/whatsapp/waha-enabled'
import {
  WahaApiError,
  assertWahaHostAllowed,
  getWahaSession,
  logoutWahaSession,
  normalizeWahaBaseUrl,
  restartWahaSession,
  upsertWahaSession,
} from '@/lib/whatsapp/waha-api'
import { WahaNotDeployedError, wahaDeploySettings, wahaSessionFor } from '@/lib/whatsapp/waha-deploy'
import {
  WAHA_SERVER_FULL_MESSAGE,
  isSingleSessionRefusal,
  savedWahaServer,
  sessionsTakenOn,
} from '@/lib/whatsapp/waha-saved-server'
import {
  readWahaState,
  syncWahaStatus,
  wahaConnectionFromConfig,
} from '@/lib/whatsapp/waha-session'

// ============================================================
// /api/whatsapp/waha — link an account's phone through WAHA.
//
// The WAHA server's address and key come from the deployment
// (src/lib/whatsapp/waha-deploy.ts), never from a person in the CRM.
// A deployment without one reuses the server saved in the database
// by the old Settings screen (src/lib/whatsapp/waha-saved-server.ts).
//
//   GET    owner: live session state, phone and QR
//          admin: whether it's connected and the phone, nothing else
//          agent/viewer: refused
//   POST   owner: set up the session on the site's WAHA server (webhook
//          and keys generated) and start it, so the QR shows. Switches
//          the account's provider to WAHA.
//   PATCH  owner: { action: 'restart' | 'logout' } on the session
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
    console.error('[whatsapp/waha]', err.upstream)
    return NextResponse.json({ error: err.message }, { status: err.httpStatus === 401 ? 400 : 502 })
  }
  console.error('[whatsapp/waha]', err)
  return NextResponse.json(
    { error: err instanceof Error ? connectorNeutral(err.message) : 'Internal server error' },
    { status: 500 }
  )
}

/**
 * The server a new link uses: the deployment's, else the one saved in
 * the database (chat site only). Null when there is neither.
 */
async function siteWahaServer() {
  const deploy = wahaDeploySettings()
  if (deploy) return deploy
  if (!isWahaEnabled()) return null
  try {
    return await savedWahaServer()
  } catch (err) {
    console.error('[whatsapp/waha] saved server lookup failed:', (err as Error).message)
    return null
  }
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
    const { supabase, accountId, role } = await requireRole('admin')
    const config = await loadConfig(supabase, accountId)
    if (!config || providerOf(config) !== 'waha') {
      return NextResponse.json({
        configured: false,
        // Lets the owner's screen say the site isn't ready instead of
        // offering a button that can't work.
        server_ready: role === 'owner' ? (await siteWahaServer()) !== null : undefined,
      })
    }
    const isOwner = role === 'owner'
    try {
      const state = await readWahaState(wahaConnectionFromConfig(config), {
        includeQr: isOwner,
      })
      await syncWahaStatus(supabase, accountId, state)
      return NextResponse.json({
        configured: true,
        state: isOwner ? state : { status: state.status, phone: state.phone, pushName: null, qr: null },
      })
    } catch (err) {
      console.error('[whatsapp/waha] state read failed:', err instanceof WahaApiError ? err.upstream : err)
      return NextResponse.json({
        configured: true,
        state: null,
        error: isOwner ? connectorNeutral(err instanceof Error ? err.message : String(err)) : 'unreachable',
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
    const { supabase, accountId, userId } = await requireRole('owner')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const existing = await loadConfig(supabase, accountId)
    const wasWaha = existing && providerOf(existing) === 'waha'

    // Server and key: an account linked before deploy settings existed
    // keeps its saved server; everyone else uses the site's, which is
    // the deployment's or, without one, the server saved in the database.
    let baseUrl: string
    let session: string
    let siteKey = ''
    const keepsSavedServer = Boolean(wasWaha && existing.waha_base_url)
    if (keepsSavedServer) {
      baseUrl = existing.waha_base_url
      session = existing.waha_session || wahaSessionFor(accountId)
    } else {
      const site = await siteWahaServer()
      if (!site) {
        return NextResponse.json(
          { error: new WahaNotDeployedError().message, code: 'waha_not_deployed' },
          { status: 503 }
        )
      }
      baseUrl = site.baseUrl
      siteKey = site.apiKey
      session = wahaSessionFor(accountId)
    }
    try {
      assertWahaHostAllowed(baseUrl)
    } catch (e) {
      console.error('[whatsapp/waha] server not allowed:', (e as Error).message)
      return NextResponse.json(
        { error: new WahaNotDeployedError().message, code: 'waha_not_deployed' },
        { status: 503 }
      )
    }
    if (!SESSION_RE.test(session)) {
      return NextResponse.json({ error: 'The WhatsApp connection name in the site settings is not valid.' }, { status: 500 })
    }
    // A new link never takes over a session another account has linked
    // on the same server (WAHA Core has only "default"; WAHA_SESSION can
    // pin one). Accounts already linked keep working as before.
    if (!keepsSavedServer && (await sessionsTakenOn(baseUrl, accountId)).has(session)) {
      return NextResponse.json(
        { error: WAHA_SERVER_FULL_MESSAGE, code: 'waha_server_full' },
        { status: 409 }
      )
    }
    // A pinned session can also hold a phone that no saved row records
    // any more (an account reset its settings without logging out). A
    // new link leaves a session with a linked phone alone.
    if (!keepsSavedServer && session !== wahaSessionFor(accountId, {})) {
      const onServer = await getWahaSession({ baseUrl, apiKey: siteKey, session })
      if (onServer?.status === 'WORKING') {
        return NextResponse.json(
          { error: WAHA_SERVER_FULL_MESSAGE, code: 'waha_server_full' },
          { status: 409 }
        )
      }
    }

    // Where WAHA should POST events: the site's own address unless the
    // deployment says WAHA reaches it another way (Docker).
    let webhookBase: string
    try {
      webhookBase = normalizeWahaBaseUrl(
        process.env.WAHA_WEBHOOK_BASE_URL?.trim() ||
          process.env.NEXT_PUBLIC_SITE_URL ||
          new URL(request.url).origin
      )
    } catch (e) {
      return NextResponse.json({ error: `Webhook URL: ${(e as Error).message}` }, { status: 500 })
    }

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
    // A previously linked account keeps its stored key; otherwise the
    // site's.
    const apiKey =
      wasWaha && existing.waha_base_url === baseUrl && existing.access_token
        ? decrypt(existing.access_token)
        : siteKey

    const conn = { baseUrl, apiKey, session }
    const webhookUrl = webhookUrlFor(webhookBase, routingKey)
    try {
      await upsertWahaSession({ ...conn, webhookUrl, hmacKey })
    } catch (err) {
      if (err instanceof WahaApiError && isSingleSessionRefusal(err.upstream)) {
        return NextResponse.json(
          { error: WAHA_SERVER_FULL_MESSAGE, code: 'waha_server_full' },
          { status: 409 }
        )
      }
      throw err
    }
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
      return NextResponse.json({ error: 'Could not save the WhatsApp connection.' }, { status: 500 })
    }

    return NextResponse.json({ success: true, state })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('owner')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { action } = (await request.json().catch(() => ({}))) as { action?: string }
    if (action !== 'restart' && action !== 'logout') {
      return NextResponse.json({ error: "action must be 'restart' or 'logout'" }, { status: 400 })
    }
    const config = await loadConfig(supabase, accountId)
    if (!config || providerOf(config) !== 'waha') {
      return NextResponse.json({ error: 'No WhatsApp number is linked to this account yet.' }, { status: 400 })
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
