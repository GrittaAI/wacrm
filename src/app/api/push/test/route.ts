import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { createSystemDataClient } from '@/lib/data/server'
import { getT } from '@/lib/i18n/translate'
import {
  getVapidKeys,
  sendOnePush,
  type PushSubscriptionRow,
} from '@/lib/notifications/web-push'

// Settings > "Send test notification": a real push through the same
// path as every notification, to each browser the caller turned
// notifications on in. { sent } is how many push services took it.

export async function POST() {
  let ctx
  try {
    ctx = await getCurrentAccount()
  } catch (err) {
    return toErrorResponse(err)
  }
  const db = createSystemDataClient()
  const { data, error } = await db
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth')
    .eq('user_id', ctx.userId)
  if (error) return NextResponse.json({ sent: 0, devices: 0 })
  const subs = (data ?? []) as PushSubscriptionRow[]
  const keys = subs.length > 0 ? await getVapidKeys(db) : null
  if (!keys) return NextResponse.json({ sent: 0, devices: subs.length })

  const t = getT('Settings.browserNotifications')
  const payload = {
    id: `test-${Date.now()}`,
    title: t('testTitle'),
    body: t('testBody'),
    tag: 'pushup-test-notification',
    url: '/notifications',
  }
  const results = await Promise.all(subs.map((s) => sendOnePush(s, payload, keys)))
  const gone = subs.filter((_, i) => results[i] === 'gone').map((s) => s.id)
  if (gone.length > 0) await db.from('push_subscriptions').delete().in('id', gone)
  return NextResponse.json({
    sent: results.filter((r) => r === 'ok').length,
    devices: subs.length,
  })
}
