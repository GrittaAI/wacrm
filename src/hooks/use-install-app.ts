'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  currentPermission,
  requestNotificationPermission,
} from '@/lib/notifications/push-client';

// The browser's install prompt event (Chrome, Edge, Android). Not in the
// DOM typings yet.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep the browser's own mini-bar away; we offer install in the menu.
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach((fn) => fn());
  });
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos() {
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

/**
 * Whether this device can install Pushup CRM right now, and how.
 * - "prompt": the browser can show its install dialog (`install()`).
 * - "ios": iPhone/iPad Safari, which installs from the Share menu.
 * - null: already installed, or the browser can't install web apps.
 */
export function useInstallApp() {
  const [mode, setMode] = useState<'prompt' | 'ios' | null>(null);

  useEffect(() => {
    const update = () => {
      if (isStandalone()) setMode(null);
      else if (deferredPrompt) setMode('prompt');
      else if (isIos()) setMode('ios');
      else setMode(null);
    };
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = deferredPrompt;
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => undefined);
    // Installing is when we ask for notification permission (it's the
    // moment the person decided to use this as an app). If they say no
    // or close it, the banner asks again on every open.
    if (choice?.outcome === 'accepted' && currentPermission() === 'default') {
      void requestNotificationPermission();
    }
    // A prompt can be used once; the browser fires a new event if allowed.
    deferredPrompt = null;
    listeners.forEach((fn) => fn());
  }, []);

  return { mode, install };
}
