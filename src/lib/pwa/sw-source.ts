// ============================================================
// The service worker's source, served at /sw.js by app/sw.js/route.ts.
//
// Kept as a template so each deploy's build version is written into the
// script. The browser re-downloads /sw.js on every app open (it is sent
// with no-store) and installs a new worker only when the bytes differ,
// which happens exactly when a new version is deployed. So:
//
//  - App code (/_next/static) is cache-first. Those files carry a
//    content hash in their name and never change, so once on the device
//    they are never downloaded again.
//  - Opening a screen of the app (an HTML navigation to one of the
//    signed-in pages) is answered from the device at once when we have
//    it, and refreshed quietly in the background for next time. Every
//    one of those pages is a client page that loads its data itself, so
//    the cached HTML is only the frame: no data, and no name or email
//    (the layout puts only the user's id in it). If the background check
//    finds the screen is no longer theirs to open (signed out, removed
//    from a coach's team), the copy is deleted and the page reloads to
//    the server's real answer, such as the sign-in page.
//  - Data (/api/*), sign-in, and Next's in-app navigation requests
//    always go to the network. Nothing personal is ever cached.
//  - Notifications: shows Web Push pop-ups and opens the right screen
//    when one is tapped (see the push handlers below).
//  - A new version wipes the old version's screens on activation.
//    Sign-out wipes everything (src/lib/pwa/device-data.ts).
// ============================================================

/** Screens that are cached for instant opening. Mirrors PROTECTED_PATHS,
 *  minus /enquiries and /pipelines, which now only redirect to /boards. */
export const CACHED_SCREEN_PREFIXES = [
  '/dashboard',
  '/inbox',
  '/contacts',
  '/boards',
  '/clients',
  '/check-ins',
  '/broadcasts',
  '/automations',
  '/flows',
  '/agents',
  '/notifications',
  '/settings',
];

export function serviceWorkerSource(version: string, assets: readonly string[] = []): string {
  return `/* Pushup service worker, version ${JSON.stringify(version)} */
"use strict";
const VERSION = ${JSON.stringify(version)};
const PREFIX = "pushup-";
const STATIC_CACHE = PREFIX + "static-v1";
const SCREENS_CACHE = PREFIX + "screens-" + VERSION;
const SCREEN_PREFIXES = ${JSON.stringify(CACHED_SCREEN_PREFIXES)};
const MAX_SCREENS = 60;
// Every code file of this build, fetched ahead after the first visit.
const ASSETS = ${JSON.stringify(assets)};
const MAX_STATIC = Math.max(400, ASSETS.length * 2 + 100);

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

const LIST_KEY = "/__pushup/assets.json";
const CODE_FILE = /\\.(js|css|woff2)$/;
let precaching = null;

/**
 * Brings this build's code files onto the device, four at a time. Only a
 * signed-in screen asks for it (dashboard-shell.tsx), on every app open,
 * so the sign-in page, public pages and a client's check-in link never
 * download the whole app, and a run cut short finishes on the next open.
 * Skipped when the phone is set to save data. Code files of builds older
 * than the previous one are dropped; the previous build's files stay, so
 * a tab still running it keeps working.
 */
async function precacheBuild() {
  if (!ASSETS.length) return;
  if (self.navigator && self.navigator.connection && self.navigator.connection.saveData) return;
  const cache = await caches.open(STATIC_CACHE);
  let saved = null;
  try {
    const hit = await cache.match(LIST_KEY);
    if (hit) saved = await hit.json();
  } catch (_e) {}
  let previous = [];
  if (saved && saved.version === VERSION) previous = saved.previous || [];
  else if (saved) previous = saved.assets || [];
  if (!saved || saved.version !== VERSION) {
    await cache.put(
      LIST_KEY,
      new Response(JSON.stringify({ version: VERSION, assets: ASSETS, previous }), {
        headers: { "content-type": "application/json" },
      }),
    );
  }
  const keep = new Set([...ASSETS, ...previous]);
  const have = await cache.keys();
  const havePaths = new Set();
  await Promise.all(
    have.map((r) => {
      const path = new URL(r.url).pathname;
      if (path === LIST_KEY) return undefined;
      if (CODE_FILE.test(path) && !keep.has(path)) return cache.delete(r);
      havePaths.add(path);
      return undefined;
    }),
  );
  const todo = ASSETS.filter((a) => !havePaths.has(a));
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const path = todo[i++];
      try {
        const res = await fetch(path, { credentials: "same-origin" });
        if (res.ok && res.type === "basic") await cache.put(path, res);
      } catch (_e) {}
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "pushup:precache") {
    if (!precaching) precaching = precacheBuild().finally(() => { precaching = null; });
    event.waitUntil(precaching);
    return;
  }
  if (event.data && event.data.type === "pushup:clear") {
    event.waitUntil(
      caches.keys().then((names) =>
        Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== STATIC_CACHE).map((n) => caches.delete(n))),
      ),
    );
  }
});

// ---------- Notifications (Web Push, migration 072) ----------
// The server sends { id, title, body, tag, url } for each notification.
// One pop-up per conversation (same tag replaces the last one). When a
// CRM tab is open, visible and focused it already shows the alert
// itself, so the pop-up is skipped (Safari always shows it: it
// requires every push to be shown).

function safePath(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/notifications";
}

async function focusedClient() {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return list.find((c) => c.visibilityState === "visible" && c.focused) || null;
}

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_e) {}
  const title = typeof data.title === "string" && data.title ? data.title : "Pushup CRM";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    tag: typeof data.tag === "string" && data.tag ? data.tag : undefined,
    // Chrome refuses renotify without a tag.
    renotify: typeof data.tag === "string" && !!data.tag,
    icon: "/icon",
    badge: "/icon",
    data: { url: safePath(data.url), id: data.id },
  };
  const isSafari = /^((?!chrome|android).)*safari/i.test((self.navigator && self.navigator.userAgent) || "");
  event.waitUntil(
    (async () => {
      if (!isSafari && (await focusedClient())) return;
      await self.registration.showNotification(title, options);
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const target = new URL(path, self.location.origin).href;
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = list.find((c) => new URL(c.url).origin === self.location.origin);
      if (client) {
        await client.focus();
        if ("navigate" in client) {
          try { await client.navigate(target); return; } catch (_e) {}
        }
        client.postMessage({ type: "pushup:open", url: path });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser renewed this device's subscription: save the new one.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keyRes = await fetch("/api/push", { credentials: "same-origin" });
        if (!keyRes.ok) return;
        const { publicKey } = await keyRes.json();
        const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
        const raw = atob((publicKey + pad).replace(/-/g, "+").replace(/_/g, "/"));
        const key = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
        const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await fetch("/api/push", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sub.toJSON()),
        });
      } catch (_e) {}
    })(),
  );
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

// The server no longer shows this screen to this visitor: a redirect (to
// sign-in), or not allowed / not found. A 5xx is a hiccup, not an answer.
function screenRefused(res) {
  return (
    res.type === "opaqueredirect" ||
    res.redirected ||
    res.status === 401 ||
    res.status === 403 ||
    res.status === 404 ||
    res.status === 410
  );
}

async function tellPage(event, message) {
  const id = event.resultingClientId || event.clientId;
  if (!id) return;
  // The page may still be starting up; try for a few seconds.
  for (let i = 0; i < 20; i++) {
    const client = await self.clients.get(id);
    if (client) { client.postMessage(message); return; }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function screen(event) {
  const request = event.request;
  const cache = await caches.open(SCREENS_CACHE);
  const hit = await cache.match(request);
  const network = (async () => {
    const preloaded = await event.preloadResponse;
    const res = preloaded || (await fetch(request));
    if (cacheableScreen(res)) {
      // Store in the background so a first visit streams straight to the page.
      event.waitUntil(cache.put(request, res.clone()).then(() => trim(SCREENS_CACHE, MAX_SCREENS)));
    } else if (res && screenRefused(res)) {
      await cache.delete(request);
      // The page was drawn from the device copy: send it to the real answer.
      if (hit) await tellPage(event, { type: "pushup:screen-refused" });
    }
    return res;
  })();
  if (hit) {
    // Answer from the device now; check with the server in the background.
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

const OFFLINE_TEXT = {
  en: ["You are offline.", "Try again"],
  es: ["Estás sin conexión.", "Reintentar"],
  pt: ["Você está offline.", "Tentar novamente"],
  ko: ["오프라인 상태입니다.", "다시 시도"],
};

function offlinePage() {
  const lang = ((self.navigator && self.navigator.language) || "en").slice(0, 2);
  const [text, retry] = OFFLINE_TEXT[lang] || OFFLINE_TEXT.en;
  const html = '<!doctype html><html lang="' + (OFFLINE_TEXT[lang] ? lang : "en") + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#070a12"><title>Pushup CRM</title><style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#070a12;color:#f3efe8;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center}.m{font-size:clamp(28px,8vw,40px);white-space:nowrap;font-weight:800;letter-spacing:.16em;text-indent:.16em;text-shadow:0 0 36px rgba(92,198,211,.42)}.b{margin-top:10px;font-size:12px;font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:#b4bbc7}p{margin-top:28px;color:#b4bbc7;font-size:15px}button{margin-top:16px;background:#5cc6d3;color:#070a12;border:0;border-radius:8px;padding:10px 18px;font-weight:600;font-size:14px;cursor:pointer}</style></head><body><div><div class="m">PUSHUP CRM</div><div class="b">by Gritta AI</div><p>' + text + '</p><button onclick="location.reload()">' + retry + '</button></div></body></html>';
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
