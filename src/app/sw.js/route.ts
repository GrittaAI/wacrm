// ============================================================
// GET /sw.js: the service worker that makes Pushup CRM installable
// and keeps its screens on the device. The script itself lives in
// src/lib/pwa/sw-source.ts; this route stamps in the build version so
// the browser installs a new worker exactly when a new version ships.
// ============================================================

import { serviceWorkerSource } from '@/lib/pwa/sw-source';

const VERSION = process.env.PUSHUP_BUILD_VERSION || 'dev';
const BODY = serviceWorkerSource(VERSION);

export const dynamic = 'force-static';

export function GET() {
  return new Response(BODY, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      // Always re-checked, so a new deploy is noticed on the next open.
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/',
    },
  });
}
