// Notifications, end to end in a real Chromium on the production build
// (fresh Postgres, local AWS fakes, a stand-in WhatsApp (WAHA) server;
// nothing reaches WhatsApp or a real phone).
//
// One account with an owner, an admin, two agents and a viewer. It checks:
//  - the "Turn on notifications" banner: asks when the browser hasn't been
//    asked, explains how to unblock when blocked, is gone once allowed,
//    and never shows for a viewer (desktop and phone);
//  - Settings > Profile: notifications have no off switch, only the
//    device's permission, a test button and the sound choice;
//  - a new lead message, an assignment (made in the Inbox), a status change
//    (made in the Inbox by the agent), a second lead message and a client's
//    check-in each reach the right people: the agent for their own chats,
//    every owner and admin for all of them, nobody else;
//  - each role's bell page shows what they were sent (desktop and phone);
//  - the device sign-up for phone push (/api/push) keeps out anything that
//    isn't a real push service.
// Every step saves a screenshot to e2e-screenshots/notifications/ with a
// report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/notifications.browser.test.ts
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { anonymous, createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/notifications');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const WAHA_PORT = 4598;
const ROUTING_KEY = `waha_${randomBytes(16).toString('hex')}`;
const WEBHOOK_SECRET = 'e2e-notify-webhook-secret';
const LEAD_PHONE = `9198${String(Date.now()).slice(-8)}`;
const LEAD_NAME = 'Neha Kapoor';

type Who = 'owner' | 'admin' | 'agent' | 'agent2' | 'viewer';
const ALL: Who[] = ['owner', 'admin', 'agent', 'agent2', 'viewer'];
const NAMES: Record<Who, string> = {
  owner: 'Asha Owner',
  admin: 'Priya Admin',
  agent: 'Ravi Agent',
  agent2: 'Sana Agent',
  viewer: 'Vik Viewer',
};
const ROLE: Record<Who, string> = { owner: 'owner', admin: 'admin', agent: 'agent', agent2: 'agent', viewer: 'viewer' };

const people = {} as Record<Who, Coach>;
const sql = pgClient();
let browser: Browser;
let waha: Server;
let conversationId = '';
const shots: string[] = [];
const checks: string[] = [];
const received: Record<string, Partial<Record<Who, string>>> = {};
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  const rows = Object.entries(received).map(([k, v]) => `| ${k} | ${ALL.map((w) => v[w] ?? '').join(' | ')} |`);
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Notifications: browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Who got what (notification rows written for each event)',
      `| Event | ${ALL.map((w) => `${NAMES[w]} (${ROLE[w]})`).join(' | ')} |`,
      `|---|${ALL.map(() => '---').join('|')}|`,
      ...rows,
      '',
      '## Screenshots',
      '| # | File | Page | What it shows |',
      '|---|---|---|---|',
      ...shots,
      '',
      `Uncaught page errors: ${pageErrors.length}`,
      ...pageErrors.slice(0, 20).map((e) => `- ${e}`),
    ].join('\n') + '\n',
  );
}

function check(text: string) {
  checks.push(text);
  writeReport();
}

async function settle(p: Page) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(600);
}

async function snap(p: Page, who: Who, name: string, note: string) {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${who}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${ROLE[who]}): ${note} |`);
  writeReport();
}

function startFakeWaha(): Promise<Server> {
  const s = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(/^\/api\/send/.test(req.url ?? '') ? JSON.stringify({ id: `true_${LEAD_PHONE}@c.us_X` }) : '{}');
    });
  });
  return new Promise((resolve) => s.listen(WAHA_PORT, () => resolve(s)));
}

/** A customer's WhatsApp message, posted the way the WAHA server does. */
async function leadWrites(text: string) {
  const body = JSON.stringify({
    event: 'message',
    session: 'default',
    timestamp: Date.now(),
    payload: {
      id: `false_${LEAD_PHONE}@c.us_3EB0${randomBytes(8).toString('hex').toUpperCase()}`,
      timestamp: Math.floor(Date.now() / 1000),
      from: `${LEAD_PHONE}@c.us`,
      fromMe: false,
      body: text,
      _data: { notifyName: LEAD_NAME },
    },
  });
  const sig = createHmac('sha512', WEBHOOK_SECRET).update(body).digest('hex');
  const res = await fetch(new URL(`/api/waha/webhook/${ROUTING_KEY}`, app()), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-hmac': sig },
    body,
  });
  expect(res.status).toBe(200);
}

interface Row {
  user_id: string;
  type: string;
  title: string;
  body: string | null;
}

/** The database's clock, so `since` and the rows' times come from one clock. */
async function dbNow(): Promise<Date> {
  const r = await sql.query(`SELECT clock_timestamp() AS now`);
  return r.rows[0].now as Date;
}

/** Notification rows written since `since`, waiting until `ready` says they're all there. */
async function rowsSince(since: Date, ready: (rows: Row[]) => boolean): Promise<Row[]> {
  let rows: Row[] = [];
  for (let tries = 0; tries < 60; tries++) {
    const r = await sql.query(
      `SELECT user_id, type, title, body FROM notifications
        WHERE account_id = $1 AND created_at >= $2
        ORDER BY created_at`,
      [people.owner.accountId, since],
    );
    rows = r.rows;
    if (ready(rows)) return rows;
    await new Promise((res) => setTimeout(res, 500));
  }
  return rows;
}

const typesFor = (rows: Row[], who: Who) =>
  rows.filter((r) => r.user_id === people[who].id).map((r) => r.type);

function record(event: string, rows: Row[]) {
  received[event] = Object.fromEntries(
    ALL.map((w) => [w, typesFor(rows, w).join(', ') || '(nothing)']),
  ) as Partial<Record<Who, string>>;
  writeReport();
}

/**
 * A signed-in browser for `who`. `permission` is what the browser says
 * about notifications: 'granted' is the real browser permission; 'default'
 * (not asked yet) and 'denied' (blocked) stand in for the browser's own
 * prompt, which a test can't click. `answer` is what that prompt answers.
 */
async function newPage(
  who: Who,
  opts: { phone?: boolean; permission?: 'granted' | 'default' | 'denied'; answer?: 'granted' | 'default' | 'denied' } = {},
): Promise<Page> {
  const ctx: BrowserContext = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
    colorScheme: 'dark',
    timezoneId: 'Asia/Kolkata',
  });
  const permission = opts.permission ?? 'granted';
  // Headless Chromium reports notifications as blocked even after a
  // grant, so the permission is also set the way a real browser would show it.
  if (permission === 'granted') await ctx.grantPermissions(['notifications'], { origin: app() });
  {
    await ctx.addInitScript(
      ([start, answer]) => {
        const N = (window as unknown as { Notification?: typeof Notification }).Notification;
        if (!N) return;
        let state = start as NotificationPermission;
        Object.defineProperty(N, 'permission', { configurable: true, get: () => state });
        (N as unknown as { requestPermission: unknown }).requestPermission = (cb?: (p: NotificationPermission) => void) => {
          // A blocked site never gets the prompt back; otherwise the person answers.
          if (state !== 'denied') state = answer as NotificationPermission;
          cb?.(state);
          return Promise.resolve(state);
        };
      },
      [permission, opts.answer ?? permission],
    );
  }
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${NAMES[who]} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    people[who].cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

const banner = (p: Page) => p.getByTestId('notification-banner');

/** Waits until the menu knows the role, so a banner that will never show has had its chance. */
async function roleLoaded(p: Page) {
  await p.locator('aside[aria-label="Primary"] nav[aria-busy="false"]').first().waitFor({ timeout: 20_000 }).catch(() => {});
  await settle(p);
}

/** Controls inside `scope` smaller than a fingertip. */
async function smallIn(p: Page, scope: string): Promise<string[]> {
  return p.locator(scope).evaluateAll((roots, min) => {
    const out: string[] = [];
    for (const root of roots) {
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a[href], [role="switch"], [role="button"]'))) {
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) continue;
        let w = r.width;
        let h = r.height;
        const label = el.closest('label');
        if (label) {
          const lr = label.getBoundingClientRect();
          w = Math.max(w, lr.width);
          h = Math.max(h, lr.height);
        }
        const after = getComputedStyle(el, '::after');
        if (after.content !== 'none' && after.position === 'absolute') {
          h = Math.max(h, parseFloat(after.height) || 0);
          w = Math.max(w, parseFloat(after.width) || 0);
        }
        if (Math.round(h) < min || Math.round(w) < min) {
          out.push(`"${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" ${Math.round(w)}x${Math.round(h)}`);
        }
      }
    }
    return out;
  }, TAP_MIN);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  people.owner = await createCoach(NAMES.owner);
  for (const w of ['admin', 'agent', 'agent2', 'viewer'] as const) {
    people[w] = await createCoach(NAMES[w]);
    // What redeeming an invite does: join the owner's account with this role.
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [
      people.owner.accountId,
      ROLE[w],
      people[w].id,
    ]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[w].id]);
    people[w].accountId = people.owner.accountId;
  }
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, status, connected_at,
                                  waha_base_url, waha_session, waha_webhook_secret, waha_phone)
     VALUES ($1, $2, 'waha', $3, $4, 'connected', now(), $5, 'default', $6, '919900000000')`,
    [
      people.owner.id,
      people.owner.accountId,
      ROUTING_KEY,
      encrypt('e2e-waha-api-key'),
      `http://localhost:${WAHA_PORT}`,
      encrypt(WEBHOOK_SECRET),
    ],
  );
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => waha?.close(r));
  await sql.end();
});

describe('asking for permission', () => {
  it('asks an agent who has not been asked, and the banner goes once they allow', async () => {
    const p = await newPage('agent', { permission: 'default', answer: 'granted' });
    await p.goto(`${app()}/inbox`);
    await banner(p).waitFor({ timeout: 20_000 });
    await expect(banner(p).getAttribute('data-mode')).resolves.toBe('ask');
    await expect(banner(p).innerText()).resolves.toContain('Turn on notifications');
    await snap(p, 'agent', 'banner-ask', 'not asked yet: "Turn on notifications" banner at the top of the app');
    await p.getByTestId('notification-banner-action').click();
    await banner(p).waitFor({ state: 'detached', timeout: 10_000 });
    await snap(p, 'agent', 'banner-allowed', 'after tapping Turn on and allowing: the banner is gone');
    check('Agent, not asked yet: the banner asks; after allowing, it goes away');

    // Hiding it lasts for this visit only; a new visit asks again.
    const again = await newPage('agent', { permission: 'default', answer: 'default' });
    await again.goto(`${app()}/dashboard`);
    await banner(again).waitFor({ timeout: 20_000 });
    await again.getByRole('button', { name: 'Hide for now' }).click();
    await banner(again).waitFor({ state: 'detached' });
    await again.goto(`${app()}/contacts`);
    await roleLoaded(again);
    expect(await banner(again).count()).toBe(0);
    const fresh = await again.context().newPage();
    await again.close();
    await fresh.goto(`${app()}/dashboard`);
    await banner(fresh).waitFor({ timeout: 20_000 });
    check('Agent who closes the prompt: "Hide for now" hides it for this visit only; the next visit asks again');
    await fresh.context().close();
    await p.context().close();
  });

  it('tells an admin whose browser blocked notifications how to allow them, on every visit', async () => {
    const p = await newPage('admin', { permission: 'denied' });
    await p.goto(`${app()}/dashboard`);
    await banner(p).waitFor({ timeout: 20_000 });
    await expect(banner(p).getAttribute('data-mode')).resolves.toBe('blocked');
    await p.getByTestId('notification-banner-action').click();
    // The full banner's line (the strip's short "Still blocked" is for the inbox on phones).
    await banner(p).getByText('Still blocked. Change the setting first').waitFor();
    await snap(p, 'admin', 'banner-blocked', 'blocked in the browser: how to allow it, and Try again (still blocked after trying)');
    check('Admin, blocked: the banner explains how to allow notifications; Try again asks again and says it is still blocked');

    await p.goto(`${app()}/settings?tab=profile`);
    const card = p.getByTestId('notifications-card');
    await card.waitFor({ timeout: 20_000 });
    await expect(p.getByTestId('notifications-status').getAttribute('data-permission')).resolves.toBe('denied');
    await expect(card.innerText()).resolves.toContain('Notifications are always on');
    expect(await card.getByRole('switch').count()).toBe(1); // the sound choice only
    await card.scrollIntoViewIfNeeded();
    await snap(p, 'admin', 'settings-blocked', 'Settings > Profile: no off switch; shows blocked, how to fix it, Try again');
    check('Admin, Settings: notifications have no off switch; the card shows the browser is blocking them, with Try again');
    await p.context().close();
  });

  it('works the same on a phone, with fingertip-sized buttons', async () => {
    const p = await newPage('agent2', { phone: true, permission: 'default', answer: 'granted' });
    await p.goto(`${app()}/inbox`);
    await banner(p).waitFor({ timeout: 20_000 });
    const small = await smallIn(p, '[data-testid="notification-banner"]');
    await snap(p, 'agent2', 'phone-banner-ask', 'phone: the Turn on banner');
    expect(small).toEqual([]);
    check('Agent on a phone: the banner shows, and its buttons are at least 44x44');

    const blocked = await newPage('agent2', { phone: true, permission: 'denied' });
    await blocked.goto(`${app()}/settings?tab=profile`);
    await blocked.getByTestId('notifications-card').waitFor({ timeout: 20_000 });
    await blocked.getByTestId('notifications-card').scrollIntoViewIfNeeded();
    const cardSmall = await smallIn(blocked, '[data-testid="notifications-card"]');
    await snap(blocked, 'agent2', 'phone-settings-blocked', 'phone: Settings > Profile notifications card, blocked');
    expect(cardSmall).toEqual([]);
    check('Agent on a phone: the Settings notifications card buttons are at least 44x44');
    await blocked.context().close();
    await p.context().close();
  });

  it('never asks a viewer, who gets no notifications', async () => {
    const p = await newPage('viewer', { permission: 'default' });
    await p.goto(`${app()}/dashboard`);
    await roleLoaded(p);
    expect(await banner(p).count()).toBe(0);
    await snap(p, 'viewer', 'no-banner', 'viewer: no notification banner');
    check('Viewer: no banner');
    await p.context().close();
  });

  it('shows the owner they are on, and sends a test', async () => {
    const p = await newPage('owner');
    await p.goto(`${app()}/dashboard`);
    await roleLoaded(p);
    expect(await banner(p).count()).toBe(0);
    await p.goto(`${app()}/settings?tab=profile`);
    const card = p.getByTestId('notifications-card');
    await card.waitFor({ timeout: 20_000 });
    await expect(p.getByTestId('notifications-status').getAttribute('data-permission')).resolves.toBe('granted');
    await card.scrollIntoViewIfNeeded();
    await p.getByTestId('notifications-test').click();
    await p.getByText(/Test (sent|shown)/).first().waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'settings-on', 'allowed: "On for this device", the test notification goes out');
    check('Owner, allowed: no banner; Settings shows "On for this device" and the test button works');
    await p.context().close();
  });
});

describe('who gets told', () => {
  it('tells every owner and admin about a new lead', async () => {
    const since = await dbNow();
    await leadWrites('Hi, I saw your ad. How much is the 12-week plan?');
    const rows = await rowsSince(since, (r) => typesFor(r, 'owner').length > 0 && typesFor(r, 'admin').length > 0);
    record('New lead writes in (nobody assigned)', rows);
    expect(typesFor(rows, 'owner')).toEqual(['new_conversation']);
    expect(typesFor(rows, 'admin')).toEqual(['new_conversation']);
    for (const w of ['agent', 'agent2', 'viewer'] as const) expect(typesFor(rows, w)).toEqual([]);
    const c = await sql.query(
      `SELECT c.id FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE ct.phone = $1 AND c.account_id = $2`,
      [LEAD_PHONE, people.owner.accountId],
    );
    conversationId = c.rows[0].id;
    check('New lead: the owner and the admin are told; agents and the viewer are not');
  });

  it('tells the agent they were given the chat, and the other admins, when the owner assigns it in the Inbox', async () => {
    const p = await newPage('owner');
    await p.goto(`${app()}/inbox?c=${conversationId}`);
    await p.getByText(LEAD_NAME).first().waitFor({ timeout: 20_000 });
    const since = await dbNow();
    await p.getByRole('button', { name: 'Assign', exact: true }).click();
    await p.getByRole('menuitem', { name: new RegExp(NAMES.agent) }).click();
    await p.getByRole('button', { name: NAMES.agent, exact: true }).waitFor();
    await snap(p, 'owner', 'assign', `Inbox: owner assigns ${LEAD_NAME} to ${NAMES.agent}`);
    const rows = await rowsSince(since, (r) => typesFor(r, 'agent').length > 0 && typesFor(r, 'admin').length > 0);
    record(`Owner assigns the chat to ${NAMES.agent}`, rows);
    expect(typesFor(rows, 'agent')).toEqual(['conversation_assigned']);
    expect(typesFor(rows, 'admin')).toEqual(['team_assigned']);
    expect(typesFor(rows, 'owner')).toEqual([]); // they did it
    for (const w of ['agent2', 'viewer'] as const) expect(typesFor(rows, w)).toEqual([]);
    check(`Assignment: ${NAMES.agent} is told it is theirs; the admin is told who got it; the owner who did it is not`);
    await p.context().close();
  });

  it('tells owners and admins when the agent changes the status', async () => {
    const p = await newPage('agent');
    await p.goto(`${app()}/inbox?c=${conversationId}`);
    await p.getByText(LEAD_NAME).first().waitFor({ timeout: 20_000 });
    const since = await dbNow();
    await p.getByRole('button', { name: 'Open', exact: true }).click();
    await p.getByRole('menuitem', { name: 'Pending' }).click();
    await p.getByRole('button', { name: 'Pending', exact: true }).waitFor();
    await snap(p, 'agent', 'status', 'Inbox: the agent marks the chat Pending');
    const rows = await rowsSince(since, (r) => typesFor(r, 'owner').length > 0 && typesFor(r, 'admin').length > 0);
    record(`${NAMES.agent} marks the chat Pending`, rows);
    expect(typesFor(rows, 'owner')).toEqual(['team_status_changed']);
    expect(typesFor(rows, 'admin')).toEqual(['team_status_changed']);
    for (const w of ['agent', 'agent2', 'viewer'] as const) expect(typesFor(rows, w)).toEqual([]);
    check('Status change by the agent: the owner and the admin are told');
    await p.context().close();
  });

  it('tells the assigned agent and every owner and admin about each new message', async () => {
    // Read everything so far, so a new message makes a fresh alert.
    await sql.query(`UPDATE notifications SET read_at = now() WHERE account_id = $1`, [people.owner.accountId]);
    const since = await dbNow();
    await leadWrites('Can I pay in two parts?');
    const ready = (r: Row[]) => (['agent', 'owner', 'admin'] as const).every((w) => typesFor(r, w).length > 0);
    const rows = await rowsSince(since, ready);
    record('The lead writes again (assigned to Ravi)', rows);
    expect(typesFor(rows, 'agent')).toEqual(['new_message']);
    expect(typesFor(rows, 'owner')).toEqual(['new_message']);
    expect(typesFor(rows, 'admin')).toEqual(['new_message']);
    for (const w of ['agent2', 'viewer'] as const) expect(typesFor(rows, w)).toEqual([]);
    check(`New message on an assigned chat: ${NAMES.agent}, the owner and the admin are told; ${NAMES.agent2} and the viewer are not`);
  });

  it("tells the coach and the admins when a client sends their check-in", async () => {
    const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const contact = await sql.query(`SELECT contact_id FROM conversations WHERE id = $1`, [conversationId]);
    const start = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    const made = await people.owner.fetch(
      '/api/coaching/clients',
      json({
        contactId: contact.rows[0].contact_id,
        packageName: '12-week fat loss',
        startDate: start,
        lengthWeeks: 12,
        checkinWeekday: 0,
        checkinTime: '09:00',
        goal: 'Lose 6 kg',
        startWeightKg: 74,
        goalWeightKg: 68,
        welcomeMessage: null,
        sendWelcome: false,
      }),
    );
    expect(made.status).toBe(201);
    const m = await made.json();
    const clientId = m.clientId ?? m.client?.id ?? m.id;
    const link = await (await people.owner.fetch(`/api/coaching/clients/${clientId}/checkin`, json({ send: false }))).json();
    const token = new URL(link.link).pathname.split('/').pop()!;
    const view = await (await anonymous(`/api/checkin/${token}`)).json();
    const answers: Record<string, unknown> = {};
    for (const q of view.questions as Array<{ id: string; type: string; options?: string[] }>) {
      if (q.type === 'number') answers[q.id] = q.id === 'weight' ? 72.4 : 4;
      else if (q.type === 'scale') answers[q.id] = 7;
      else if (q.type === 'choice') answers[q.id] = q.options?.[0];
      else if (q.type === 'yesno') answers[q.id] = true;
      else answers[q.id] = 'Felt strong this week';
    }
    const photos: Array<{ slot: string; key: string }> = [];
    for (const slot of ['front', 'side', 'back']) {
      const bytes = Buffer.from(`fake-jpeg-${slot}`);
      const target = await (await anonymous(`/api/checkin/${token}/upload`, json({ contentType: 'image/jpeg', size: bytes.length }))).json();
      const u = new URL(target.url);
      const put = await fetch(`${inject('e2e').fake}/${u.hostname.split('.')[0]}${u.pathname}${u.search}`, {
        method: target.method ?? 'PUT',
        headers: target.headers,
        body: bytes,
      });
      expect(put.status).toBe(200);
      photos.push({ slot, key: target.key });
    }
    const since = await dbNow();
    const submit = await anonymous(`/api/checkin/${token}`, json({ answers, photos, note: 'Back on track', submit: true }));
    expect(submit.status).toBe(200);
    const rows = await rowsSince(since, (r) => typesFor(r, 'owner').includes('checkin_submitted') && typesFor(r, 'admin').includes('checkin_submitted'));
    record('The client sends their weekly check-in (coach: owner)', rows);
    expect(typesFor(rows, 'owner')).toEqual(['checkin_submitted']);
    expect(typesFor(rows, 'admin')).toEqual(['checkin_submitted']);
    for (const w of ['agent2', 'viewer'] as const) expect(typesFor(rows, w)).toEqual([]);
    check('Check-in sent: the coach and the admin are told');
  });
});

// What each person's Notifications page must show, as the page words it.
const BELL: Record<Who, string[]> = {
  owner: [`New message from ${LEAD_NAME}`, 'Conversation status changed', 'Check-in received'],
  admin: [`New message from ${LEAD_NAME}`, 'Conversation assigned', 'Conversation status changed', 'Check-in received', 'Client assigned'],
  agent: [`New message from ${LEAD_NAME}`, 'New conversation assigned'],
  agent2: ['No notifications yet'],
  viewer: ['No notifications yet'],
};

describe("each person's bell", () => {
  for (const w of ALL) {
    it(`shows ${NAMES[w]} (${ROLE[w]}) what they were sent, on desktop and phone`, async () => {
      const mine = await sql.query(`SELECT title FROM notifications WHERE user_id = $1`, [people[w].id]);
      for (const phone of [false, true]) {
        const p = await newPage(w, { phone });
        await p.goto(`${app()}/notifications`);
        await roleLoaded(p);
        for (const text of BELL[w]) await p.getByText(text, { exact: true }).first().waitFor({ timeout: 20_000 });
        await snap(p, w, phone ? 'bell-phone' : 'bell', `${phone ? 'phone: ' : ''}Notifications page, ${mine.rows.length} notification(s)`);
        await p.context().close();
      }
      check(`${NAMES[w]} (${ROLE[w]}): the Notifications page lists their ${mine.rows.length} notification(s): ${BELL[w].join('; ')}`);
    });
  }
});

describe('phone push sign-up', () => {
  it('gives out the public key and only accepts real push services', async () => {
    const key = await people.agent.fetch('/api/push');
    expect(key.status).toBe(200);
    const { publicKey } = await key.json();
    expect(publicKey).toMatch(/^[\w-]{80,}$/);

    // A made-up phone: real P-256 point and auth secret, Google's push service.
    const { generateKeyPairSync } = await import('node:crypto');
    const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
    const p256dh = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(jwk.x as string, 'base64url'),
      Buffer.from(jwk.y as string, 'base64url'),
    ]).toString('base64url');
    const auth = randomBytes(16).toString('base64url');
    const post = (endpoint: string) =>
      people.agent.fetch('/api/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint, keys: { p256dh, auth } }),
      });

    const ok = await post(`https://fcm.googleapis.com/fcm/send/e2e-${randomBytes(8).toString('hex')}`);
    expect(ok.status).toBe(200);
    const evil = await post('https://evil.example.com/collect');
    expect(evil.status).toBe(400);
    const local = await post('http://localhost:3000/hook');
    expect(local.status).toBe(400);
    const saved = await sql.query(`SELECT endpoint FROM push_subscriptions WHERE user_id = $1`, [people.agent.id]);
    expect(saved.rows.map((r) => new URL(r.endpoint).host)).toEqual(['fcm.googleapis.com']);
    expect((await anonymous('/api/push', { method: 'POST', body: '{}' })).status).toBeGreaterThanOrEqual(401);
    check('Phone push sign-up: saves a Google push address; refuses any other address and anyone signed out');
  });

  it('has no uncaught page errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
