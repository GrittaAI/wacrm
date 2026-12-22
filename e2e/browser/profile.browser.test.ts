// Speed profile: how long each click takes, how many requests and database
// calls it makes, and how much code the first visit downloads. Runs only when
// PROFILE=1 (the "Speed profile" workflow), on the production build with the
// fake Data API set to wait FAKE_DATA_API_DELAY_MS per call, standing in for
// the trip from the app to Aurora. Writes e2e-screenshots/profile.md and
// profile.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page, type Request } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots');
const app = () => inject('e2e').app;
const fake = () => inject('e2e').fake;
const DELAY = Number(process.env.FAKE_DATA_API_DELAY_MS ?? 0);

let browser: Browser;
let ctx: BrowserContext;
let page: Page;
let coach: Coach;

interface Row {
  step: string;
  urlMs: number | null;
  appearMs?: number | null;
  settledMs: number;
  apiRequests: number;
  pageRequests: number;
  dbCalls: number;
  slowestApiMs: number;
  slowestApi: string;
  apiTotalMs: number;
  lastApiEndMs?: number;
  lastBusy?: string;
  timeline?: string;
}
const rows: Row[] = [];
const extra: Record<string, unknown> = {};

// Every request the page makes, with when it started and ended.
let lastBusy = '';
const live = new Map<Request, { url: string; start: number; end?: number; kind: 'api' | 'page' | 'other'; what: string }>();
const PAGE_DELAY = Number(process.env.PROFILE_PAGE_DELAY_MS ?? 0);

function what(r: Request): string {
  try {
    const b = JSON.parse(r.postData() ?? 'null');
    if (Array.isArray(b?.queries)) return `batch[${b.queries.map((q: { target?: string }) => q.target).join(',')}]`;
    if (b?.target) return `${b.kind ?? ''}:${b.target}`;
  } catch {}
  return '';
}

function kind(r: Request): 'api' | 'page' | 'other' {
  const u = new URL(r.url());
  if (u.pathname.startsWith('/api/')) return 'api';
  if (r.resourceType() === 'document' || u.searchParams.has('_rsc') || r.headers()['rsc'] === '1') return 'page';
  return 'other';
}

async function dbStats(reset = false): Promise<{ calls: number }> {
  const res = await fetch(`${fake()}/__stats`, { method: reset ? 'POST' : 'GET' });
  return res.json();
}

/** Waits until no app request has been open for 400 ms and no placeholder or spinner shows. */
async function settle(p: Page, since: number, timeout = 30_000): Promise<number> {
  const until = Date.now() + timeout;
  let quietFrom = 0;
  lastBusy = '';
  while (Date.now() < until) {
    const open = [...live.values()].some((x) => x.start >= since && x.end === undefined && x.kind !== 'other');
    const busy = await p
      .evaluate(() =>
        {
          const el = [...document.querySelectorAll('.skeleton-shimmer, .animate-pulse, .animate-spin, .pushup-splash')].find((e) => {
            const r = (e as HTMLElement).getBoundingClientRect();
            const cs = getComputedStyle(e as HTMLElement);
            return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.opacity !== '0';
          });
          return el ? `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ').slice(0, 4).join('.')} in ${el.closest('main,aside,header,[role=dialog]')?.tagName.toLowerCase() ?? 'page'}` : '';
        }
      )
      .catch(() => 'evaluate failed');
    if (busy) lastBusy = busy;
    if (!open && !busy) {
      if (!quietFrom) quietFrom = Date.now();
      if (Date.now() - quietFrom >= 400) return quietFrom - since;
    } else quietFrom = 0;
    await p.waitForTimeout(50);
  }
  return timeout;
}

async function measure(step: string, act: () => Promise<void>, urlPart?: string) {
  await page.waitForTimeout(800); // let background polling go quiet
  await dbStats(true);
  await page.evaluate(() => {
    const w = window as unknown as { __appear?: number; __obs?: MutationObserver };
    w.__appear = 0;
    w.__obs?.disconnect();
    w.__obs = new MutationObserver((list) => {
      if (w.__appear) return;
      for (const m of list) for (const n of m.addedNodes) {
        if (n instanceof HTMLElement && n.closest('main') && n.getBoundingClientRect().height > 0) { w.__appear = Date.now(); return; }
      }
    });
    w.__obs.observe(document.body, { childList: true, subtree: true });
  });
  const t0 = Date.now();
  await act();
  let urlMs: number | null = null;
  if (urlPart) {
    await page.waitForURL((u) => u.pathname.startsWith(urlPart), { timeout: 30_000 });
    urlMs = Date.now() - t0;
  }
  const settledMs = await settle(page, t0);
  const appearAt = await page.evaluate(() => (window as unknown as { __appear?: number }).__appear ?? 0);
  const db = await dbStats();
  const mine = [...live.values()].filter((x) => x.start >= t0 && x.start <= t0 + settledMs + 50);
  const api = mine.filter((x) => x.kind === 'api');
  const durations = api.map((x) => ({ ms: (x.end ?? Date.now()) - x.start, url: x.url }));
  const slowest = durations.sort((a, b) => b.ms - a.ms)[0];
  rows.push({
    step,
    urlMs,
    appearMs: appearAt ? appearAt - t0 : null,
    settledMs,
    apiRequests: api.length,
    pageRequests: mine.filter((x) => x.kind === 'page').length,
    dbCalls: db.calls,
    slowestApiMs: slowest?.ms ?? 0,
    slowestApi: slowest ? new URL(slowest.url).pathname : '',
    apiTotalMs: durations.reduce((s, d) => s + d.ms, 0),
    lastApiEndMs: Math.max(0, ...mine.filter((x) => x.kind !== 'other').map((x) => (x.end ?? 0) - t0)),
    lastBusy,
    timeline: mine
      .filter((x) => x.kind !== 'other')
      .map((x) => `${x.kind === 'page' ? 'P' : 'A'}:${new URL(x.url).pathname.replace('/api/', '')}${x.what ? '(' + x.what + ')' : ''}@${x.start - t0}-${(x.end ?? 0) - t0}`)
      .join(' '),
  });
  console.log(step, JSON.stringify(rows[rows.length - 1]));
}

function write() {
  mkdirSync(OUT, { recursive: true });
  const md = [
    `Data API delay per call: ${DELAY} ms; app server delay per page request: ${PAGE_DELAY} ms`,
    '',
    '| Click | Address changed (ms) | Screen appears (ms) | Screen finished (ms) | /api requests | Page requests | Database calls | Slowest /api (ms) | Slowest /api | All /api time (ms) | Last request done (ms) | Last thing still loading |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.step} | ${r.urlMs ?? '-'} | ${r.appearMs ?? '-'} | ${r.settledMs} | ${r.apiRequests} | ${r.pageRequests} | ${r.dbCalls} | ${r.slowestApiMs} | ${r.slowestApi} | ${r.apiTotalMs} | ${r.lastApiEndMs ?? '-'} | ${r.lastBusy ?? ''} |`),
    '',
    '```json',
    JSON.stringify(extra, null, 2),
    '```',
  ];
  writeFileSync(path.join(OUT, 'profile.md'), md.join('\n') + '\n');
  writeFileSync(path.join(OUT, 'profile.json'), JSON.stringify({ delayMs: DELAY, rows, extra }, null, 2));
}

async function seed() {
  const sql = pgClient();
  await sql.connect();
  try {
    const cols = async (t: string) =>
      new Set((await sql.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [t])).rows.map((r) => r.column_name as string));
    const msgCols = await cols('messages');
    // 250 contacts; 60 of them have a conversation of 30 messages.
    const contacts = await sql.query(
      `INSERT INTO contacts (user_id, account_id, phone, name)
       SELECT $1, $2, '9198' || lpad(g::text, 8, '0'), 'Seed Person ' || lpad(g::text, 3, '0')
       FROM generate_series(1, 250) g RETURNING id, name`,
      [coach.id, coach.accountId]
    );
    const withChats = contacts.rows.slice(0, 60);
    for (let i = 0; i < withChats.length; i++) {
      const at = new Date(Date.now() - i * 3_600_000).toISOString();
      const conv = await sql.query(
        `INSERT INTO conversations (user_id, account_id, contact_id, status, last_message_text, last_message_at, unread_count)
         VALUES ($1, $2, $3, 'open', $4, $5, $6) RETURNING id`,
        [coach.id, coach.accountId, withChats[i].id, `Last note from ${withChats[i].name}`, at, i % 4]
      );
      const acct = msgCols.has('account_id');
      await sql.query(
        `INSERT INTO messages (conversation_id, ${acct ? 'account_id, ' : ''}sender_type, content_type, content_text, status, created_at)
         SELECT $1, ${acct ? '$3, ' : ''}CASE WHEN g % 2 = 0 THEN 'agent' ELSE 'customer' END, 'text',
                'Message ' || g || ' in this chat about training and food', 'read', $2::timestamptz - ((30 - g) || ' minutes')::interval
         FROM generate_series(1, 30) g`,
        acct ? [conv.rows[0].id, at, coach.accountId] : [conv.rows[0].id, at]
      );
    }
  } finally {
    await sql.end();
  }
}

function signIn(c: BrowserContext) {
  return c.addCookies(
    coach.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    })
  );
}

describe.skipIf(!process.env.PROFILE)('speed profile', () => {
  beforeAll(async () => {
    coach = await createCoach('Profile Coach');
    await seed();
    browser = await chromium.launch();
    ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await signIn(ctx);
    ctx.on('request', (r) => live.set(r, { url: r.url(), start: Date.now(), kind: kind(r), what: what(r) }));
    if (PAGE_DELAY) {
      // Stands in for the trip to the app server on AWS (about 0.3 s from
      // India when it is awake): every page and screen request waits first.
      await ctx.route('**/*', async (route) => {
        const r = route.request();
        if (kind(r) === 'page') await new Promise((res) => setTimeout(res, PAGE_DELAY));
        await route.fallback();
      });
    }
    const done = (r: Request) => {
      const x = live.get(r);
      if (x && x.end === undefined) x.end = Date.now();
    };
    ctx.on('requestfinished', done);
    ctx.on('requestfailed', done);
    page = await ctx.newPage();
  }, 300_000);

  afterAll(async () => {
    write();
    await browser?.close();
  });

  it('first visit to the dashboard', async () => {
    await dbStats(true);
    const t0 = Date.now();
    await page.goto(`${app()}/dashboard`, { waitUntil: 'commit' });
    const settledMs = await settle(page, t0, 60_000);
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
      const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((r) => r.initiatorType === 'script' || r.name.endsWith('.js'));
      const css = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((r) => r.name.endsWith('.css'));
      return {
        serverResponseMs: Math.round(n.responseStart - n.requestStart),
        htmlKb: Math.round(n.transferSize / 1024),
        firstPaintMs: fcp && Math.round(fcp),
        domReadyMs: Math.round(n.domContentLoadedEventEnd),
        jsFiles: scripts.length,
        jsKb: Math.round(scripts.reduce((s, r) => s + (r.transferSize || r.encodedBodySize), 0) / 1024),
        jsUnzippedKb: Math.round(scripts.reduce((s, r) => s + r.decodedBodySize, 0) / 1024),
        cssKb: Math.round(css.reduce((s, r) => s + (r.transferSize || r.encodedBodySize), 0) / 1024),
      };
    });
    const db = await dbStats();
    const api = [...live.values()].filter((x) => x.kind === 'api' && x.start >= t0);
    extra.firstVisit = { ...nav, settledMs, apiRequests: api.length, dbCalls: db.calls };
    console.log('first visit', JSON.stringify(extra.firstVisit));
    rows.push({ step: 'First visit: Dashboard', urlMs: null, settledMs, apiRequests: api.length, pageRequests: 1, dbCalls: db.calls, slowestApiMs: 0, slowestApi: '', apiTotalMs: 0 });
    expect(settledMs).toBeGreaterThan(0);
  }, 120_000);

  const ROUTES = ['/inbox', '/enquiries', '/contacts', '/clients', '/check-ins', '/broadcasts', '/automations', '/notifications', '/settings', '/dashboard'];
  for (const route of ROUTES) {
    it(`click ${route}`, async () => {
      await measure(`Click ${route}`, () => page.locator(`aside a[href="${route}"]`).first().click(), route);
    }, 60_000);
  }
  // The same clicks again, now that every screen has been opened once.
  for (const route of ROUTES) {
    it(`click ${route} again`, async () => {
      await measure(`Again: ${route}`, () => page.locator(`aside a[href="${route}"]`).first().click(), route);
    }, 60_000);
  }

  it('open a chat in the inbox', async () => {
    await page.locator('aside a[href="/inbox"]').first().click();
    await page.waitForURL(/\/inbox/);
    await settle(page, Date.now());
    await measure('Open a chat in Inbox', () => page.getByRole('button', { name: /Seed Person 001/ }).first().click());
    await measure('Open another chat', () => page.getByRole('button', { name: /Seed Person 005/ }).first().click());
  }, 90_000);

  it('open a contact', async () => {
    await page.locator('aside a[href="/contacts"]').first().click();
    await page.waitForURL(/\/contacts/);
    await settle(page, Date.now());
    await measure('Open a contact', () => page.getByText('Seed Person 010').first().click());
  }, 60_000);

  it('reload the dashboard (second visit)', async () => {
    await measure('Reload Dashboard', async () => {
      await page.goto(`${app()}/dashboard`, { waitUntil: 'commit' });
    });
  }, 60_000);
});
