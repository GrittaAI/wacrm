// ============================================================
// The service worker's source, served at /sw.js by app/sw.js/route.ts.
//
// Kept as a template so each deploy's build version is written into the
// script. The browser re-downloads /sw.js on every app open (it is sent
// with no-store) and installs a new worker only when the bytes differ,
// which happens exactly when a new version is deployed. So:
//
//  - App code (/_next/static, icons) is cache-first. Those files carry a
//    content hash in their name and never change, so once on the device
//    they are never downloaded again.
//  - Opening a screen of the app (an HTML navigation to one of the
//    signed-in pages) is answered from the device at once when we have
//    it, and refreshed quietly in the background for next time. Every
//    one of those pages is a client page that loads its data itself, so
//    the cached HTML is only the frame, never someone's data.
//  - Data (/api/*), sign-in, and Next's in-app navigation requests
//    always go to the network. Nothing personal is ever cached.
//  - A new version wipes the old version's screens on activation.
//    Sign-out wipes everything (src/lib/pwa/device-data.ts).
// ============================================================

/** Screens that are cached for instant opening. Mirrors PROTECTED_PATHS. */
export const CACHED_SCREEN_PREFIXES = [
  '/dashboard',
  '/inbox',
  '/contacts',
  '/enquiries',
  '/clients',
  '/check-ins',
  '/pipelines',
  '/broadcasts',
  '/automations',
  '/flows',
  '/agents',
  '/notifications',
  '/settings',
];

export function serviceWorkerSource(version: string): string {
  return `/* Pushup service worker, version ${JSON.stringify(version)} */
"use strict";
const VERSION = ${JSON.stringify(version)};
const PREFIX = "pushup-";
const STATIC_CACHE = PREFIX + "static-v1";
const SCREENS_CACHE = PREFIX + "screens-" + VERSION;
const SCREEN_PREFIXES = ${JSON.stringify(CACHED_SCREEN_PREFIXES)};
const MAX_SCREENS = 60;
const MAX_STATIC = 400;

self.addEventListener("install", (event) => {
  // Take over as soon as this version is installed. Pages already open
  // keep running the code they loaded; the next screen they open comes
  // from this version (Next.js reloads a page whose build is older).
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith(PREFIX + "screens-") && n !== SCREENS_CACHE)
          .map((n) => caches.delete(n)),
      );
      if (self.registration.navigationPreload) {
        try { await self.registration.navigationPreload.enable(); } catch (_e) {}
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "pushup:clear") {
    event.waitUntil(
      caches.keys().then((names) =>
        Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n))),
      ),
    );
  }
});

function isStaticAsset(url) {
  // Only files whose name carries a content hash: they never change.
  return url.pathname.startsWith("/_next/static/");
}

function isCachedScreen(url) {
  return SCREEN_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(p + "/"));
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

async function staticFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    cache.put(request, res.clone()).then(() => trim(STATIC_CACHE, MAX_STATIC));
  }
  return res;
}

function cacheableScreen(res) {
  if (!res || !res.ok || res.redirected || res.type !== "basic") return false;
  const type = res.headers.get("content-type") || "";
  return type.includes("text/html");
}

async function screen(event) {
  const request = event.request;
  const cache = await caches.open(SCREENS_CACHE);
  const network = (async () => {
    const preloaded = await event.preloadResponse;
    const res = preloaded || (await fetch(request));
    if (cacheableScreen(res)) {
      await cache.put(request, res.clone());
      trim(SCREENS_CACHE, MAX_SCREENS);
    } else if (res && (res.redirected || res.status === 401 || res.status === 403)) {
      // Signed out or not allowed any more: forget this screen.
      await cache.delete(request);
    }
    return res;
  })();
  const hit = await cache.match(request);
  if (hit) {
    // Answer from the device now; refresh for next time in the background.
    event.waitUntil(network.catch(() => undefined));
    return hit;
  }
  try {
    return await network;
  } catch (err) {
    const fallback = await cache.match(request, { ignoreSearch: true });
    if (fallback) return fallback;
    return offlinePage();
  }
}

function offlinePage() {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#070a12"><title>Pushup CRM</title><style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#070a12;color:#f3efe8;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center}.m{font-size:40px;font-weight:800;letter-spacing:.16em;text-indent:.16em;text-shadow:0 0 36px rgba(92,198,211,.42)}.b{margin-top:10px;font-size:12px;font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:#b4bbc7}p{margin-top:28px;color:#b4bbc7;font-size:15px}button{margin-top:16px;background:#5cc6d3;color:#070a12;border:0;border-radius:8px;padding:10px 18px;font-weight:600;font-size:14px;cursor:pointer}</style></head><body><div><div class="m">PUSHUP</div><div class="b">by Gritta AI</div><p>You are offline.</p><button onclick="location.reload()">Try again</button></div></body></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Data, auth and Next's in-app navigation payloads: always live.
  if (url.pathname.startsWith("/api/")) return;
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return;

  if (isStaticAsset(url)) {
    event.respondWith(staticFirst(request));
    return;
  }
  if (request.mode === "navigate" && isCachedScreen(url)) {
    event.respondWith(screen(event));
    return;
  }
});
`;
}
