'use client';

/**
 * Browser side of notifications: asking for permission, saving this
 * device's Web Push subscription, and showing a pop-up through the
 * service worker (Android Chrome and installed apps refuse
 * `new Notification()`; only `registration.showNotification` works
 * there).
 *
 * Notifications are always on (docs/DECISIONS.md, "Notifications are
 * always on"): there is no in-app off switch. The only gate is the
 * browser's own permission, which the app asks for when the app is
 * installed and on every open while it isn't granted.
 */

export type PermissionState = NotificationPermission | 'unsupported';

export const PERMISSION_CHANGE_EVENT = 'pushup:notification-permission';

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function pushSupported(): boolean {
  return (
    notificationsSupported() &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function currentPermission(): PermissionState {
  if (!notificationsSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function announce() {
  window.dispatchEvent(new Event(PERMISSION_CHANGE_EVENT));
}

/** The service worker, or null (dev, or a browser without one). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    if (!existing) return null;
    // Registered but still installing: wait briefly for it.
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
  } catch {
    return null;
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

let ensuring: Promise<boolean> | null = null;
const SAVED_KEY = 'pushup:push-endpoint';

/**
 * Make sure this device has a push subscription saved for the signed-in
 * teammate. Safe to call on every app open: it only talks to the server
 * when something changed (once per tab session otherwise). Returns
 * whether push is set up.
 */
export function ensurePushSubscription(accountId?: string | null): Promise<boolean> {
  ensuring ??= (async () => {
    try {
      if (!pushSupported() || currentPermission() !== 'granted') return false;
      const reg = await registration();
      if (!reg) return false;
      const res = await fetch('/api/push', { credentials: 'same-origin' });
      if (!res.ok) return false;
      const { publicKey } = (await res.json()) as { publicKey: string };
      const key = keyBytes(publicKey);

      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe().catch(() => undefined);
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });

      let saved: string | null = null;
      try {
        saved = sessionStorage.getItem(SAVED_KEY);
      } catch {
        // storage disabled: just save again
      }
      // Saved once per tab for this account: joining another account
      // saves it again under the new one.
      const mark = `${accountId ?? ''}|${sub.endpoint}`;
      if (saved !== mark) {
        const save = await fetch('/api/push', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(sub.toJSON()),
        });
        if (!save.ok) return false;
        try {
          sessionStorage.setItem(SAVED_KEY, mark);
        } catch {
          // fine
        }
      }
      return true;
    } catch (err) {
      console.error('[notifications] push setup failed:', err);
      return false;
    } finally {
      ensuring = null;
    }
  })();
  return ensuring;
}

/** Whether this device already receives Web Push. */
export async function hasPushSubscription(): Promise<boolean> {
  try {
    if (!pushSupported()) return false;
    const reg = await registration();
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch {
    return false;
  }
}

/**
 * Ask the browser for permission (must run from a tap), then set up
 * push. Resolves with the browser's answer.
 */
export async function requestNotificationPermission(): Promise<PermissionState> {
  if (!notificationsSupported()) return 'unsupported';
  let result: NotificationPermission;
  try {
    result = await new Promise<NotificationPermission>((resolve) => {
      // Older Safari takes a callback instead of returning a promise.
      const maybe = window.Notification.requestPermission(resolve);
      if (maybe && typeof maybe.then === 'function') maybe.then(resolve);
    });
  } catch {
    result = window.Notification.permission;
  }
  announce();
  if (result === 'granted') await ensurePushSubscription();
  return result;
}

/**
 * Show a pop-up on this device: through the service worker when there
 * is one (the only way on Android), else with the page API.
 */
export async function showDeviceNotification(
  title: string,
  options: { body?: string; tag?: string; url?: string }
): Promise<boolean> {
  if (currentPermission() !== 'granted') return false;
  const reg = await registration();
  if (reg) {
    try {
      await reg.showNotification(title, {
        body: options.body,
        tag: options.tag,
        icon: '/icon',
        badge: '/icon',
        data: { url: options.url ?? '/notifications' },
      });
      return true;
    } catch {
      // fall back below
    }
  }
  try {
    const n = new Notification(title, {
      body: options.body,
      tag: options.tag,
      icon: '/icon',
    });
    n.onclick = () => {
      window.focus();
      if (options.url) window.location.assign(options.url);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop pushes to this device (sign-out, so the next person on a shared
 * device doesn't get the last one's alerts). The server drops the row
 * the next time it pushes to the dead subscription.
 */
export async function removePushSubscription(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    await sub?.unsubscribe();
    sessionStorage.removeItem(SAVED_KEY);
  } catch {
    // nothing to remove
  }
}
