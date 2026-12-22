// The app as something you install and open again: the Pushup opening
// screen, shimmer placeholders while data is on its way, the Install app
// option, the service worker keeping screens on the device, the offline
// page, and device data cleared on sign-out.
//
// Same stack as click-through.browser.test.ts (production build, fresh
// Postgres, local AWS fakes). Screenshots go to e2e-screenshots/pwa-*.png
// with a line each in e2e-screenshots/pwa-report.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';

import { createCoach, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots');
const DESKTOP = { width: 1440, height: 900 };

let browser: Browser;
let ctx: BrowserContext;
let page: Page;
let coach: Coach;
let shot = 0;
const report: string[] = [];
const pageErrors: string[] = [];
const app = () => inject('e2e').app;

function writeReport(extra: string[] = []) {
  writeFileSync(
    path.join(OUT, 'pwa-report.md'),
    ['| # | Screenshot | Page | What it shows |', '|---|---|---|---|', ...report, ...extra].join('\n') + '\n',
  );
}

/** A screenshot taken as the page looks now, animations left running. */
async function snap(p: Page, name: string, note: string) {
  shot += 1;
  const file = `pwa-${String(shot).padStart(2, '0')}-${name}.png`;
  await p.screenshot({ path: path.join(OUT, file), fullPage: false });
  report.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${note} |`);
  writeReport();
  console.log(`saved ${file}`);
}

/** Data requests wait `ms` before going out, so the placeholders stay on screen long enough to see. */
async function slowData(ms: number) {
  await ctx.route(/\/api\//, async (route) => {
    const type = route.request().resourceType();
    if (type === 'fetch' || type === 'xhr') await new Promise((r) => setTimeout(r, ms));
    await route.fallback();
  });
}

function signIn() {
  const cookies = coach.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  });
  return ctx.addCookies(cookies);
}

async function cacheNames(p: Page) {
  return p.evaluate(async () => (await caches.keys()).sort());
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  coach = await createCoach('Kabir Shah');
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark' });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${p.url()}: ${e.message}`)));
  page = await ctx.newPage();
}, 180_000);

afterAll(async () => {
  writeReport(['', `Uncaught page errors: ${pageErrors.length}`, ...pageErrors.map((e) => `- ${e}`)]);
  await browser?.close();
});

describe('opening the app', () => {
  it('shows the Pushup opening screen with its bar on the first load', async () => {
    await page.goto(`${app()}/login`, { waitUntil: 'domcontentloaded' });
    const splash = page.locator('.pushup-splash');
    await expect(splash.isVisible()).resolves.toBe(true);
    await expect(splash.innerText()).resolves.toMatch(/PUSHUP CRM[\s\S]*by Gritta AI/i);
    await page.waitForTimeout(250);
    await snap(page, 'opening-screen', 'Pushup opening screen, bar filling');
    // It lifts away by itself.
    await splash.waitFor({ state: 'detached', timeout: 10_000 });
    await snap(page, 'sign-in-after-opening', 'Sign-in page once the opening screen has gone');
  });

  it('does not show the opening screen again in the same tab', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.pushup-splash').isVisible()).resolves.toBe(false);
  });

  it('offers a web app manifest and app icons', async () => {
    const res = await page.request.get(`${app()}/manifest.webmanifest`);
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m.name).toBe('Pushup CRM');
    expect(m.display).toBe('standalone');
    for (const icon of m.icons as { src: string }[]) {
      expect((await page.request.get(`${app()}${icon.src}`)).ok(), icon.src).toBe(true);
    }
    const sw = await page.request.get(`${app()}/sw.js`);
    expect(sw.ok()).toBe(true);
    expect(sw.headers()['cache-control']).toMatch(/no-store/);
    expect(await sw.text()).toMatch(/Pushup service worker, version "/);
  });
});

describe('installing the app', () => {
  // Chrome's own install check, the one behind "Install app" on Android and
  // computers. It needs an ordinary (not private) browser profile, so each
  // case gets a fresh profile folder.
  for (const [label, opts] of [
    ['computer', { viewport: DESKTOP }],
    ['Android phone', { ...devices['Pixel 7'] }],
  ] as const) {
    it(`Chrome on a ${label} finds nothing stopping the install`, async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'pushup-install-'));
      const c = await chromium.launchPersistentContext(dir, { ...opts, colorScheme: 'dark' });
      try {
        const p = c.pages()[0] ?? (await c.newPage());
        await p.goto(`${app()}/login`, { waitUntil: 'networkidle' });
        await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
        const cdp = await c.newCDPSession(p);
        const manifest = (await cdp.send('Page.getAppManifest')) as { url: string; errors: unknown[] };
        expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
        expect(manifest.errors).toEqual([]);
        let errors: unknown[] = [];
        await expect
          .poll(async () => {
            errors = ((await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: unknown[] }).installabilityErrors;
            return errors;
          }, { timeout: 15_000 })
          .toEqual([]);
        // The sign-in page must not pull the whole app onto the device.
        if (label === 'computer') {
          await p.waitForTimeout(6000);
          const cached = await p.evaluate(async () => (await (await caches.open('pushup-static-v1')).keys()).length);
          const swText = await (await p.request.get(`${app()}/sw.js`)).text();
          const all = (JSON.parse(swText.match(/const ASSETS = (\[.*?\]);/)![1]) as string[]).length;
          expect(cached, 'code files saved by the sign-in page').toBeLessThan(all / 2);
        }
        report.push(`| - | - | /login | Chrome install check on a ${label}: no problems found |`);
        writeReport();
      } finally {
        await c.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  }
});

describe('signed in', () => {
  beforeAll(() => signIn());

  it('shows shimmer placeholders, not loading text, while data is on its way', async () => {
    await slowData(4000);
    for (const [route, name] of [
      ['/dashboard', 'dashboard'],
      ['/inbox', 'inbox'],
      ['/contacts', 'contacts'],
      ['/broadcasts', 'broadcasts'],
    ] as const) {
      await page.goto(`${app()}${route}`, { waitUntil: 'domcontentloaded' });
      await page.locator('.skeleton-shimmer').first().waitFor({ timeout: 10_000 });
      const text = (await page.locator('body').innerText()).toLowerCase();
      expect(text, `loading text on ${route}`).not.toMatch(/loading|waking up|please wait/);
      await snap(page, `shimmer-${name}`, `${name}: shimmer placeholders while data loads`);
    }
    await ctx.unrouteAll({ behavior: 'ignoreErrors' });
    await page.goto(`${app()}/dashboard`, { waitUntil: 'networkidle' });
    await snap(page, 'dashboard-loaded', 'Dashboard once data has arrived');
  });

  it('keeps the screens on the device with a service worker', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // The first visit installs the worker; the next navigation is under its control.
    for (const route of ['/dashboard', '/inbox', '/contacts']) {
      await page.goto(`${app()}${route}`, { waitUntil: 'networkidle' });
    }
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
    const names = await cacheNames(page);
    expect(names).toContain('pushup-static-v1');
    expect(names.some((n) => n.startsWith('pushup-screens-'))).toBe(true);
    const cached = await page.evaluate(async () => {
      const name = (await caches.keys()).find((n) => n.startsWith('pushup-screens-'))!;
      return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname).sort();
    });
    expect(cached).toEqual(expect.arrayContaining(['/contacts', '/dashboard', '/inbox']));
    // Data never goes into the caches.
    const allUrls = await page.evaluate(async () => {
      const out: string[] = [];
      for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(new URL(r.url).pathname);
      return out;
    });
    expect(allUrls.filter((u) => u.startsWith('/api/'))).toEqual([]);
  });

  it('brings every screen\'s code onto the device after the first visit', async () => {
    const swText = await (await page.request.get(`${app()}/sw.js`)).text();
    const assets = JSON.parse(swText.match(/const ASSETS = (\[.*?\]);/)![1]) as string[];
    expect(assets.length).toBeGreaterThan(20);
    await expect
      .poll(
        async () =>
          page.evaluate(async (want) => {
            const have = new Set((await (await caches.open('pushup-static-v1')).keys()).map((r) => new URL(r.url).pathname));
            return want.filter((a) => !have.has(a)).length;
          }, assets),
        { timeout: 30_000, interval: 1000 },
      )
      .toBe(0);
    report.push(`| - | - | /dashboard | All ${assets.length} code files of this version are on the device |`);
    writeReport();
  });

  it('opens a menu screen at once, before the server answers', async () => {
    // Every screen request takes 1.5 s, like a slow or sleeping server.
    const slow = async (route: import('playwright').Route) => {
      const r = route.request();
      if (r.headers()['rsc'] === '1' || r.resourceType() === 'document') await new Promise((res) => setTimeout(res, 1500));
      await route.fallback();
    };
    const targets = ['/contacts', '/clients', '/broadcasts'];
    const fetched = new Set<string>();
    const onRequest = (r: import('playwright').Request) => {
      if (r.headers()['rsc'] !== '1') return;
      const path = new URL(r.url()).pathname;
      if (targets.includes(path)) r.response().then((res) => res?.ok() && fetched.add(path)).catch(() => undefined);
    };
    page.on('request', onRequest);
    await page.goto(`${app()}/dashboard`, { waitUntil: 'networkidle' });
    // The menu screens are fetched ahead once the app is quiet.
    await expect.poll(() => targets.filter((t) => !fetched.has(t)), { timeout: 20_000, interval: 250 }).toEqual([]);
    page.off('request', onRequest);
    await page.waitForTimeout(300);
    await ctx.route('**/*', slow);
    try {
      for (const route of targets) {
        const t0 = Date.now();
        await page.locator(`aside a[href="${route}"]`).first().click();
        await page.waitForURL((u) => u.pathname === route, { timeout: 10_000 });
        // The new screen itself (its shimmer or its heading) is on show, not just the address.
        await page.locator('main .skeleton-shimmer, main .animate-pulse, main h1').first().waitFor({ state: 'visible', timeout: 10_000 });
        const ms = Date.now() - t0;
        // The menu marks the new screen straight away, not the old one.
        expect(await page.locator(`aside a[href="${route}"]`).first().getAttribute('class')).toContain('text-primary');
        expect(await page.locator('aside a[href="/dashboard"]').first().getAttribute('class')).not.toContain('text-primary');
        console.log(`click ${route}: screen shown in ${ms} ms`);
        expect(ms, route).toBeLessThan(500);
        if (route === '/contacts') await snap(page, 'click-screen-at-once', `Contacts ${ms} ms after the click, with the server taking 1.5 s`);
        await page.waitForTimeout(1500);
      }
    } finally {
      await ctx.unroute('**/*', slow);
    }
  });

  it('opens a visited screen with no internet, and shows the offline page for one never opened', async () => {
    await ctx.setOffline(true);
    await page.goto(`${app()}/contacts`, { waitUntil: 'domcontentloaded' });
    await page.locator('aside, nav').first().waitFor({ timeout: 10_000 });
    await page.waitForTimeout(1500);
    await snap(page, 'offline-visited-screen', 'Contacts opened with no internet: the screen frame comes from the device');
    await page.goto(`${app()}/notifications`, { waitUntil: 'domcontentloaded' });
    await page.getByText('You are offline').waitFor({ timeout: 10_000 });
    await snap(page, 'offline-page', 'A screen never opened before, with no internet: the offline page');
    await ctx.setOffline(false);
  });

  it('shows Install app in the account menu when the browser offers it', async () => {
    await page.goto(`${app()}/dashboard`, { waitUntil: 'networkidle' });
    // Headless Chromium never offers installing by itself, so stand in for the browser's offer.
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt?: () => Promise<void>; userChoice?: Promise<unknown> };
      e.prompt = async () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await page.locator('aside button[aria-haspopup="menu"], aside [data-slot="dropdown-menu-trigger"]').last().click();
    await page.getByText('Install app').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(400); // let the menu finish opening
    await snap(page, 'install-app-menu', 'Account menu with Install app');
    await page.keyboard.press('Escape');
  });

  it('keeps no name or email in a saved screen, and sends an expired sign-in to the sign-in page', async () => {
    await page.goto(`${app()}/contacts`, { waitUntil: 'networkidle' });
    const html = await page.evaluate(async () => {
      const name = (await caches.keys()).find((n) => n.startsWith('pushup-screens-'))!;
      const res = await (await caches.open(name)).match('/contacts');
      return res ? await res.text() : '';
    });
    expect(html.length).toBeGreaterThan(0);
    expect(html).not.toContain(coach.email);
    expect(html).not.toContain(coach.name);
    // The sign-in runs out while the screen is still saved on the device.
    await ctx.clearCookies();
    await page.goto(`${app()}/contacts`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(/\/login/, { timeout: 15_000 });
    await expect(page.locator('body').innerText()).resolves.not.toContain(coach.name);
    await snap(page, 'expired-sign-in', 'A saved screen opened after the sign-in ran out: straight to the sign-in page');
    await signIn();
  });

  it('clears the device copy of screens and profile on sign-out', async () => {
    await page.goto(`${app()}/dashboard`, { waitUntil: 'networkidle' });
    expect((await cacheNames(page)).some((n) => n.startsWith('pushup-screens-'))).toBe(true);
    await page.locator('aside button[aria-haspopup="menu"], aside [data-slot="dropdown-menu-trigger"]').last().click();
    await page.getByText('Sign out').click();
    await page.waitForURL(/\/login/, { timeout: 15_000 });
    const names = await cacheNames(page);
    expect(names.filter((n) => n.startsWith('pushup-screens-'))).toEqual([]);
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('pushup:')));
    expect(keys).toEqual([]);
    await snap(page, 'signed-out', 'Signed out: the device copy is gone');
  });

  it('had no uncaught errors in the page', () => {
    expect(pageErrors).toEqual([]);
  });
});
