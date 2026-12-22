'use client';

import { useEffect } from 'react';
// Loaded with the root layout so the browser's install offer is caught
// however early it fires.
import '@/hooks/use-install-app';

/** How often an open app asks whether a new version is out. */
const UPDATE_CHECK_MS = 30 * 60 * 1000;

/**
 * Registers /sw.js, which keeps the app's code and screens on the device
 * and swaps them only when a new version is deployed. Production only:
 * in development a cached screen would hide code changes.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    let registration: ServiceWorkerRegistration | null = null;
    let lastCheck = Date.now();

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        registration = reg;
      })
      .catch((err) => {
        console.warn('[pwa] service worker registration failed:', err);
      });

    // An installed app can stay open for days. When it comes back to the
    // front, check (at most every 30 minutes) for a new version.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !registration) return;
      if (Date.now() - lastCheck < UPDATE_CHECK_MS) return;
      lastCheck = Date.now();
      registration.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return null;
}
