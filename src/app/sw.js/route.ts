// ============================================================
// GET /sw.js: the service worker that makes Pushup CRM installable
// and keeps its screens on the device. The script itself lives in
// src/lib/pwa/sw-source.ts; this route stamps in the build version so
// the browser installs a new worker exactly when a new version ships.
// ============================================================

import { readdirSync } from 'node:fs';
import path from 'node:path';

import { serviceWorkerSource } from '@/lib/pwa/sw-source';

const VERSION = process.env.PUSHUP_BUILD_VERSION || 'dev';

/**
 * Every code, style and font file of this build (/_next/static), read once
 * when the build writes this route. The worker fetches them all in the
 * background after the first visit, so every screen's code is already on
 * the device before it is first opened.
 */
function buildAssets(): string[] {
  const root = path.join(process.cwd(), '.next', 'static');
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), r);
      else if (/\.(js|css|woff2)$/.test(entry.name)) out.push(`/_next/static/${r}`);
    }
  };
  try {
    walk(root, '');
  } catch {
    return [];
  }
  return out.sort();
}

const BODY = serviceWorkerSource(VERSION, buildAssets());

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
