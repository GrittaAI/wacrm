'use client';

import { useEffect } from 'react';
// Loaded with the root layout so the browser's install offer is caught
// however early it fires.
import '@/hooks/use-install-app';

/** How often an open app asks whether a new version is out. */
const UPDATE_CHECK_MS = 30 * 60 * 1000;
/** A new version arriving this soon after the page opened reloads at once. */
const FRESH_PAGE_MS = 15 * 1000;

// Set up as early as possible, before React hydrates.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  // The worker drew this page from the device copy, then the server said
  // it is not this visitor's to open any more (signed out, removed from a
  // team): load the server's real answer instead.
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    if (event.data?.type === 'pushup:screen-refused') window.location.reload();
  });
  navigator.serviceWorker.startMessages();

  // A new version has taken over while this page still runs the old
  // code. Reload into the new one: straight away if the page has only
  // just opened (nobody is working in it yet), otherwise the next time
  // it goes to the background, so nothing typed is lost.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (document.visibilityState === 'hidden' || performance.now() < FRESH_PAGE_MS) {
      window.location.reload();
      return;
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') window.location.reload();
    };
    document.addEventListener('visibilitychange', onHidden);
  });
}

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
