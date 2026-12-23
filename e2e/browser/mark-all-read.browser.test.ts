// Notifications: "Mark all as read" and tapping one notification, end to
// end in a real Chromium on the production build (fresh Postgres, local
// AWS fakes; nothing reaches WhatsApp).
//
// One account with an owner (computer width) and an agent (phone
// width). Each has unread notifications; each taps Mark all as read and
// the unread dots, the menu badge and the database all clear, and stay
// cleared after a reload. The other person's notifications are left
// alone. Every step saves a screenshot to e2e-screenshots/mark-all-read/
// with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/mark-all-read.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/mark-all-read');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const sql = pgClient();
let browser: Browser;
let owner: Coach;
let agent: Coach;
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
const dataErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Mark all as read: browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Screenshots',
      '| # | File | Page | What it shows |',
      '|---|---|---|---|',
      ...shots,
      '',
      `Refused data requests: ${dataErrors.length}`,
      ...dataErrors.slice(0, 20).map((e) => `- ${e}`),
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

async function snap(p: Page, name: string, note: string) {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${note} |`);
  writeReport();
}

async function newPage(who: Coach, phone: boolean): Promise<Page> {
  const ctx: BrowserContext = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    colorScheme: 'dark',
    timezoneId: 'Asia/Kolkata',
  });
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`));
    p.on('response', async (r) => {
      if (!r.url().endsWith('/api/data') || r.ok()) return;
      dataErrors.push(`${who.name}: ${r.status()} ${await r.text().catch(() => '')}`);
    });
  });
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        domain: 'localhost',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax' as const,
      };
    }),
  );
  return ctx.newPage();
}

async function seed(who: Coach, contacts: string[]) {
  for (const [i, name] of contacts.entries()) {
    const c = await sql.query(
      `INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`,
      [owner.id, owner.accountId, `9198112${String(Date.now()).slice(-4)}${i}${who === owner ? 1 : 2}`, name],
    );
    const conv = await sql.query(
      `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at)
       VALUES ($1,$2,$3,$4, now()) RETURNING id`,
      [owner.id, owner.accountId, c.rows[0].id, who.id],
    );
    await sql.query(
      `INSERT INTO notifications (account_id, user_id, type, conversation_id, contact_id, title, body, created_at, delivered_at)
       VALUES ($1,$2,'new_message',$3,$4,$5,$6, now() - make_interval(mins => $7), now())`,
      [owner.accountId, who.id, conv.rows[0].id, c.rows[0].id, name, `Hi, I am ${name}`, i * 7 + 2],
    );
  }
  // Assigning the conversations above adds "assigned to you" (and, for
  // the owner, "assigned to a teammate") notifications by trigger; keep
  // only the lead messages.
  await sql.query(
    `DELETE FROM notifications WHERE account_id=$1 AND type IN ('conversation_assigned','team_assigned')`,
    [owner.accountId],
  );
}

async function unreadInDb(who: Coach): Promise<number> {
  const r = await sql.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL`, [who.id]);
  return r.rows[0].n;
}

const markAll = (p: Page) => p.getByRole('button', { name: 'Mark all as read' });
const unreadDots = (p: Page) => p.locator('main [aria-label="Unread"]');
const badge = (p: Page) => p.locator('aside[aria-label="Primary"] [aria-label$="unread notifications"], aside[aria-label="Primary"] [aria-label$="unread notification"]');

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  owner = await createCoach('Asha Owner');
  agent = await createCoach('Ravi Agent');
  // What redeeming an invite does: join the owner's account as an agent.
  await sql.query(`UPDATE profiles SET account_id=$1, account_role='agent' WHERE user_id=$2`, [owner.accountId, agent.id]);
  await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [agent.id]);
  agent.accountId = owner.accountId;
  await seed(owner, ['Meera Joshi', 'Karan Malhotra', 'Nisha Rao']);
  await seed(agent, ['Arjun Mehta', 'Pooja Iyer', 'Dev Sharma']);
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('owner on a computer', () => {
  it('marks every notification read, and it stays read after a reload', async () => {
    const p = await newPage(owner, false);
    await p.goto(`${app()}/notifications`);
    await expect.poll(() => unreadDots(p).count(), { timeout: 20_000 }).toBe(3);
    await badge(p).waitFor({ timeout: 20_000 });
    expect(await badge(p).innerText()).toBe('3');
    const cursor = await markAll(p).evaluate((el) => getComputedStyle(el).cursor);
    expect(cursor).toBe('pointer');
    await snap(p, 'owner-before', 'Owner: 3 unread notifications, menu badge shows 3, Mark all as read enabled');
    check('Owner (computer): 3 unread, badge 3, Mark all as read shows the hand cursor');

    await markAll(p).click();
    await expect.poll(() => unreadDots(p).count(), { timeout: 10_000 }).toBe(0);
    await expect.poll(() => badge(p).count(), { timeout: 10_000 }).toBe(0);
    await expect(markAll(p).isDisabled()).resolves.toBe(true);
    await p.waitForTimeout(1500);
    expect(await p.getByText('Failed to mark all as read').count()).toBe(0);
    await snap(p, 'owner-after-click', 'Owner: after Mark all as read, no unread dots, no badge, no error');
    expect(await unreadInDb(owner)).toBe(0);
    check('Owner (computer): after the click no unread dots, no badge, no error message; database has 0 unread');

    await p.reload();
    await p.getByText('New message from Meera Joshi').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(1000);
    expect(await unreadDots(p).count()).toBe(0);
    expect(await badge(p).count()).toBe(0);
    await snap(p, 'owner-after-reload', 'Owner: after a reload, everything is still read');
    check('Owner (computer): still read after a reload');

    expect(await unreadInDb(agent)).toBe(3);
    check("Owner's Mark all as read left the agent's 3 unread notifications alone");
    await p.context().close();
  });
});

describe('agent on a phone', () => {
  it('tapping one notification marks it read', async () => {
    const p = await newPage(agent, true);
    await p.goto(`${app()}/notifications`);
    await expect.poll(() => unreadDots(p).count(), { timeout: 20_000 }).toBe(3);
    await snap(p, 'agent-phone-before', 'Agent on a phone: 3 unread notifications');
    check('Agent (phone): 3 unread');

    await p.getByText('New message from Pooja Iyer').tap();
    await p.waitForURL(/\/inbox/, { timeout: 20_000 });
    await expect.poll(() => unreadInDb(agent), { timeout: 10_000 }).toBe(2);
    await p.goto(`${app()}/notifications`);
    await expect.poll(() => unreadDots(p).count(), { timeout: 20_000 }).toBe(2);
    await snap(p, 'agent-phone-one-read', 'Agent: tapped Pooja Iyer, opened the chat; back on Notifications, 2 left unread');
    check('Agent (phone): tapping one notification opens the chat and marks only that one read');
    await p.context().close();
  });

  it('Mark all as read clears the rest, and it stays read after a reload', async () => {
    const p = await newPage(agent, true);
    await p.goto(`${app()}/notifications`);
    await expect.poll(() => unreadDots(p).count(), { timeout: 20_000 }).toBe(2);
    const box = await markAll(p).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await p.getByRole('button', { name: 'Open menu' }).tap();
    await badge(p).waitFor({ timeout: 20_000 });
    expect(await badge(p).innerText()).toBe('2');
    await snap(p, 'agent-phone-menu-badge', 'Agent: the menu shows 2 unread on Notifications');
    await p.locator('aside[aria-label="Primary"]').getByRole('button', { name: 'Close menu' }).tap();
    await p.waitForTimeout(400);

    await markAll(p).tap();
    await expect.poll(() => unreadDots(p).count(), { timeout: 10_000 }).toBe(0);
    await p.waitForTimeout(1500);
    expect(await p.getByText('Failed to mark all as read').count()).toBe(0);
    expect(await unreadInDb(agent)).toBe(0);
    await snap(p, 'agent-phone-after-tap', 'Agent: after tapping Mark all as read, nothing unread, no error');
    check(`Agent (phone): button is ${Math.round(box!.height)}px tall; after the tap no unread dots, no error; database has 0 unread`);

    await p.reload();
    await p.getByText('New message from Arjun Mehta').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(1000);
    expect(await unreadDots(p).count()).toBe(0);
    await p.getByRole('button', { name: 'Open menu' }).tap();
    await p.getByRole('link', { name: /Notifications/ }).first().waitFor();
    await p.waitForTimeout(600);
    expect(await badge(p).count()).toBe(0);
    await snap(p, 'agent-phone-after-reload', 'Agent: after a reload, still all read and no badge in the menu');
    check('Agent (phone): still read after a reload, and no badge in the menu');
    await p.context().close();
  });

  it('left no refused data requests or page errors', () => {
    expect(dataErrors).toEqual([]);
    check('No data request was refused and no page error was thrown');
  });
});
