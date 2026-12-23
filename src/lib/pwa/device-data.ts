// ============================================================
// What this app keeps on the device, and how it is wiped.
//
// Two stores, both owned by the signed-in person:
//  - Cache Storage, filled by the service worker (/sw.js is served from
//    src/app/sw.js/route.ts). Every cache it creates starts with
//    SW_CACHE_PREFIX. The app-code cache (SHARED_CACHE) holds only the
//    app's own script and style files, the same for everyone, so it is
//    kept: the next sign-in then opens fast.
//  - localStorage keys starting with LOCAL_PREFIX (the profile summary
//    in use-auth.tsx, so the sidebar paints without a database trip).
//  - This device's Web Push subscription, so the next person to sign in
//    here doesn't get the last one's notifications (it is made again
//    for whoever signs in, see push-client.ts).
//
// Both are cleared on sign-out and whenever a sign-in screen opens, so
// the next person on a shared device never sees the last one's screens.
// ============================================================

import { removePushSubscription } from '@/lib/notifications/push-client';

export const SW_CACHE_PREFIX = 'pushup-';
export const LOCAL_PREFIX = 'pushup:';
/** Hashed app code only (/_next/static): nothing personal. */
export const SHARED_CACHE = 'pushup-static-v1';

function clearLocal() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(LOCAL_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Storage disabled (private mode, quota). Nothing was saved then.
  }
}

async function clearCaches() {
  try {
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(SW_CACHE_PREFIX) && name !== SHARED_CACHE)
        .map((name) => caches.delete(name))
    );
  } catch {
    // Cache Storage unavailable (http, private mode). Nothing to clear.
  }
}

/**
 * Wipe everything this app keeps on the device for the signed-in
 * person. Safe to call anywhere in the browser; never throws.
 */
export async function clearDeviceData(): Promise<void> {
  if (typeof window === 'undefined') return;
  clearLocal();
  await Promise.all([clearCaches(), removePushSubscription()]);
}

/** Read a JSON value this app saved, or null. */
export function readLocal<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Save a JSON value under this app's prefix. Silently skips on error. */
export function writeLocal(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_PREFIX + key, JSON.stringify(value));
  } catch {
    // Quota or disabled storage: the app simply loads it next time.
  }
}
