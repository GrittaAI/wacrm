import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { createSystemDataClient } from '@/lib/data/server'
import { getVapidKeys, isAllowedPushEndpoint } from '@/lib/notifications/web-push'
import { fromB64url } from '@/lib/notifications/web-push-crypto'

// Web Push subscriptions for the signed-in teammate (migration 072).
//   GET    -> the public key a browser subscribes with
//   POST   -> save this browser's subscription { endpoint, keys: { p256dh, auth } }
//   DELETE -> forget it { endpoint }
// The tables are closed to browsers; every write here is checked
// against the caller and done with the system client.

export async function GET() {
  try {
    await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const keys = await getVapidKeys(createSystemDataClient())
  if (!keys) {
    return NextResponse.json({ error: 'push_unavailable' }, { status: 503 })
  }
  return NextResponse.json(
    { publicKey: keys.publicKey },
    { headers: { 'Cache-Control': 'private, max-age=3600' } },
  )
}

function validKey(value: unknown, length: number, exact: boolean): value is string {
  if (typeof value !== 'string' || value.length > 200 || !/^[A-Za-z0-9_-]+=*$/.test(value)) {
    return false
  }
  const bytes = fromB64url(value).length
  return exact ? bytes === length : bytes >= length
}

export async function POST(request: Request) {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const body = (await request.json().catch(() => null)) as {
    endpoint?: unknown
    keys?: { p256dh?: unknown; auth?: unknown }
  } | null
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : ''
  const p256dh = body?.keys?.p256dh
  const auth = body?.keys?.auth
  if (
    !endpoint ||
    endpoint.length > 1000 ||
    !isAllowedPushEndpoint(endpoint) ||
    !validKey(p256dh, 65, true) ||
    !validKey(auth, 16, false)
  ) {
    return NextResponse.json({ error: 'invalid_subscription' }, { status: 400 })
  }
  const userAgent = (request.headers.get('user-agent') ?? '').slice(0, 300)
  const now = new Date().toISOString()

  // One row per browser. If this browser was saved for someone else
  // (a shared computer), it moves to whoever is signed in now.
  const { error } = await createSystemDataClient()
    .from('push_subscriptions')
    .upsert(
      {
        account_id: ctx.accountId,
        user_id: ctx.userId,
        endpoint,
        p256dh,
        auth,
        user_agent: userAgent,
        updated_at: now,
      },
      { onConflict: 'endpoint' },
    )
  if (error) {
    console.error('[push] save subscription failed:', error.message)
    return NextResponse.json({ error: 'save_failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint : ''
  if (!endpoint) {
    return NextResponse.json({ error: 'invalid_subscription' }, { status: 400 })
  }
  await createSystemDataClient()
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', endpoint)
    .eq('user_id', ctx.userId)
  return NextResponse.json({ ok: true })
}
