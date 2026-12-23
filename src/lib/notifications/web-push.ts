import type { DataClient } from '@/lib/data';
import type { Notification } from '@/types';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import { getT } from '@/lib/i18n/translate';
import { notificationHref, notificationText } from './notification-text';
import {
  encryptPushPayload,
  generateVapidKeys,
  isValidVapidKeys,
  vapidAuthorization,
  type VapidKeys,
} from './web-push-crypto';

/**
 * Web Push: phone and desktop pop-ups that arrive even when no CRM tab
 * is open (migration 072). Each browser that allows notifications saves
 * a push subscription; when a notification row is flushed, every
 * subscription of its recipient gets an encrypted push, and the service
 * worker (src/lib/pwa/sw-source.ts) shows it.
 *
 * Costs nothing extra on AWS: the push services (Google, Mozilla,
 * Apple, Microsoft) are free, and the only storage is two small tables.
 * Best-effort throughout: a push failure never breaks the write that
 * caused it.
 */

/** Push services we deliver to. Anything else is refused (no SSRF). */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'web.push.apple.com',
  'updates.push.services.mozilla.com',
];
const PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    PUSH_HOSTS.includes(host) ||
    PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

let cachedKeys: VapidKeys | null = null;

/**
 * The account-wide VAPID key pair, made on first use and kept in
 * web_push_keys (private key encrypted with ENCRYPTION_KEY). Null when
 * the table isn't there yet (app deployed before the migration).
 */
export async function getVapidKeys(db: DataClient): Promise<VapidKeys | null> {
  if (cachedKeys) return cachedKeys;
  try {
    const read = async (): Promise<VapidKeys | null> => {
      const { data, error } = await db
        .from('web_push_keys')
        .select('public_key, private_key_encrypted')
        .eq('id', 1)
        .maybeSingle();
      if (error || !data) return null;
      const row = data as { public_key: string; private_key_encrypted: string };
      // A key saved before the padding fix can be 31 bytes; pad it back.
      const d = Buffer.from(decrypt(row.private_key_encrypted), 'base64url');
      const keys = {
        publicKey: row.public_key,
        privateKey: Buffer.concat([Buffer.alloc(Math.max(0, 32 - d.length)), d]).toString('base64url'),
      };
      return isValidVapidKeys(keys) ? keys : null;
    };

    let keys = await read();
    if (!keys) {
      const fresh = generateVapidKeys();
      // Two servers may race here: the first insert wins, everyone
      // re-reads the stored pair.
      await db.from('web_push_keys').upsert(
        {
          id: 1,
          public_key: fresh.publicKey,
          private_key_encrypted: encrypt(fresh.privateKey),
        },
        { onConflict: 'id', ignoreDuplicates: true }
      );
      keys = await read();
    }
    if (keys) cachedKeys = keys;
    return keys;
  } catch (err) {
    console.error('[push] VAPID keys unavailable:', err);
    return null;
  }
}

/** For tests. */
export function resetVapidKeyCache(): void {
  cachedKeys = null;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What the service worker receives. */
export interface PushPayload {
  id: string;
  title: string;
  body: string;
  /** Collapses follow-ups: one pop-up per conversation. */
  tag: string;
  url: string;
}

function vapidSubject(): string {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (site && /^https:\/\//.test(site)) {
    try {
      return new URL(site).origin;
    } catch {
      // fall through
    }
  }
  return 'https://crm.grittaai.com';
}

/**
 * Turn flushed rows into pop-up text, with teammate and contact names
 * looked up once for the batch.
 */
export async function buildPushPayloads(
  db: DataClient,
  rows: readonly Notification[]
): Promise<Map<string, PushPayload>> {
  const actorIds = [
    ...new Set(rows.map((r) => r.actor_user_id).filter(Boolean)),
  ] as string[];
  const contactIds = [
    ...new Set(rows.map((r) => r.contact_id).filter(Boolean)),
  ] as string[];
  const actors = new Map<string, string>();
  const contacts = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data } = await db
      .from('profiles')
      .select('user_id, full_name, email')
      .in('user_id', actorIds);
    for (const p of (data ?? []) as {
      user_id: string;
      full_name: string | null;
      email: string | null;
    }[]) {
      const name = p.full_name || p.email;
      if (name) actors.set(p.user_id, name);
    }
  }
  if (contactIds.length > 0) {
    const { data } = await db
      .from('contacts')
      .select('id, name, phone')
      .in('id', contactIds);
    for (const c of (data ?? []) as {
      id: string;
      name: string | null;
      phone: string | null;
    }[]) {
      const name = c.name || c.phone;
      if (name) contacts.set(c.id, name);
    }
  }

  const t = getT('Notifications');
  const payloads = new Map<string, PushPayload>();
  for (const row of rows) {
    const { title, body } = notificationText(
      row,
      {
        actor: row.actor_user_id ? actors.get(row.actor_user_id) : null,
        contact: row.contact_id ? contacts.get(row.contact_id) : null,
      },
      t
    );
    payloads.set(row.id, {
      id: row.id,
      title,
      body: (body ?? '').slice(0, 300),
      tag: row.conversation_id ?? row.id,
      url: notificationHref(row),
    });
  }
  return payloads;
}

type Fetch = typeof fetch;

/**
 * Send one push. Returns 'gone' when the browser has dropped the
 * subscription (it should be deleted), 'ok' or 'failed' otherwise.
 */
export async function sendOnePush(
  sub: Pick<PushSubscriptionRow, 'endpoint' | 'p256dh' | 'auth'>,
  payload: PushPayload,
  keys: VapidKeys,
  fetchImpl: Fetch = fetch
): Promise<'ok' | 'gone' | 'failed'> {
  if (!isAllowedPushEndpoint(sub.endpoint)) return 'gone';
  try {
    const body = encryptPushPayload(
      Buffer.from(JSON.stringify(payload), 'utf8'),
      sub.p256dh,
      sub.auth
    );
    const res = await fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        TTL: String(24 * 60 * 60),
        Urgency: 'high',
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        Authorization: vapidAuthorization(sub.endpoint, keys, vapidSubject()),
      },
      body: new Uint8Array(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    if (!res.ok) {
      console.error(
        '[push] push service answered',
        res.status,
        new URL(sub.endpoint).hostname
      );
      return 'failed';
    }
    return 'ok';
  } catch (err) {
    console.error('[push] send failed:', err);
    return 'failed';
  }
}

/**
 * Push every row to every browser its recipient turned notifications on
 * in. Best-effort: never throws.
 */
export async function pushNotifications(
  db: DataClient,
  rows: readonly Notification[],
  fetchImpl: Fetch = fetch
): Promise<number> {
  if (rows.length === 0) return 0;
  try {
    const userIds = [...new Set(rows.map((r) => r.user_id))];
    const { data: subs, error } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .in('user_id', userIds);
    // Table missing (migration not applied yet) or nobody subscribed.
    if (error || !subs || subs.length === 0) return 0;

    const keys = await getVapidKeys(db);
    if (!keys) return 0;
    const payloads = await buildPushPayloads(db, rows);

    const byUser = new Map<string, PushSubscriptionRow[]>();
    for (const s of subs as PushSubscriptionRow[]) {
      const list = byUser.get(s.user_id) ?? [];
      list.push(s);
      byUser.set(s.user_id, list);
    }

    const gone = new Set<string>();
    let sent = 0;
    await Promise.all(
      rows.flatMap((row) =>
        (byUser.get(row.user_id) ?? []).map(async (sub) => {
          const payload = payloads.get(row.id);
          if (!payload) return;
          const result = await sendOnePush(sub, payload, keys, fetchImpl);
          if (result === 'gone') gone.add(sub.id);
          if (result === 'ok') sent += 1;
        })
      )
    );
    if (gone.size > 0) {
      await db.from('push_subscriptions').delete().in('id', [...gone]);
    }
    return sent;
  } catch (err) {
    console.error('[push] pushNotifications failed:', err);
    return 0;
  }
}
