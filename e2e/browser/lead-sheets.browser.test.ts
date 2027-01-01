// Leads from Google Sheets and leads-only mode (DECISIONS.md 2026-12-29),
// in a real Chromium on the production build. A stand-in for Google
// serves the sheet (e2e/preload.cjs sends docs.google.com to it).
//
// The owner pastes a link, checks the columns, connects; a new row
// becomes a card at the next minute check. They turn on "Show only
// leads' chats": the Inbox goes, a private chat on the same number can't
// be reached from anywhere, and a chat opens from a card, for a lead who
// never wrote too. An agent opens the chat of a card given to them.
// Runs on a client-site build (NEXT_PUBLIC_WAHA_ENABLED=true); on any other
// build it checks that the sheet settings aren't offered.
// Screenshots and report.md: e2e-screenshots/lead-sheets/.
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { createCoach, pgClient, type Coach } from '../session';
import { screenshotWholePage, sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-sheets');
const PNID = `e2e-pnid-sheets-${randomUUID().slice(0, 8)}`;
const SHEET = `https://docs.google.com/spreadsheets/d/1E2eSheetForLeadsAbCdEfGhIjKlMnOpQrStUv/edit?usp=sharing`;
const HEAD = 'id,created_time,ad_name,form_name,what_is_your_goal?,full_name,phone_number,email';
const rows = [
  'l:1,2026-12-28,Winter 12-week plan,Winter form,Lose 5 kg,Asha Rao,p:+919811700001,asha@example.com',
  'l:2,2026-12-28,Winter 12-week plan,Winter form,"Build muscle, get fit",Karan Shah,p:+919811700002,karan@example.com',
  'l:3,2026-12-28,Yoga for backs,Winter form,Back pain,Divya Nair,p:+919811700003,divya@example.com',
  'l:4,2026-12-28,Yoga for backs,Winter form,,Test Person,call me,',
];
let shared = true;
const CLIENT_SITE = process.env.NEXT_PUBLIC_WAHA_ENABLED === 'true';

let google: Server;
let browser: Browser;
let owner: Coach;
let agent: Coach;
let friendChat = '';
const sql = pgClient();
const checks: string[] = [];
const shots: string[] = [];
const errors: string[] = [];
const app = () => inject('e2e').app;

function report() {
  writeFileSync(path.join(OUT, 'report.md'), ['# Leads from Google Sheets: browser test', '', ...checks.map((c) => `- ${c}`), '', ...shots, '', `Uncaught page errors: ${errors.length}`, ...errors].join('\n') + '\n');
}
const ok = (c: string) => {
  checks.push(c);
  report();
};
async function snap(p: Page, name: string, whole = false) {
  const file = `${String(shots.length + 1).padStart(2, '0')}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
  if (whole) await screenshotWholePage(p, { path: path.join(OUT, file) });
  else await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`- ${file}`);
}
async function page(who: Coach, phone = false): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    colorScheme: 'light', timezoneId: 'Asia/Kolkata', isMobile: phone, hasTouch: phone, deviceScaleFactor: 2,
  });
  await ctx.addCookies(who.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  }));
  const p = await ctx.newPage();
  await p.addInitScript(() => localStorage.setItem('wacrm.mode', 'light'));
  p.on('pageerror', (e) => errors.push(`${p.url()}: ${e.message}`));
  return p;
}
const cron = () => fetch(new URL('/api/lead-sheets/cron', app()), { headers: { 'x-cron-secret': inject('e2e').cronSecret } });
const card = (p: Page, name: string) => p.getByTestId('opportunity-board').locator('[data-card-id]', { hasText: name }).first();
const inboxLink = (p: Page) => p.locator('aside a[href="/inbox"]');

async function stranger(from: string, name: string, text: string) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [{ from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
    } }] }],
  });
  const sig = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  return fetch(new URL('/api/whatsapp/webhook', app()), {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` }, body,
  });
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  google = createServer((_req, res) => {
    if (!shared) return void res.writeHead(200, { 'content-type': 'text/html' }).end('<html>Sign in</html>');
    res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': "attachment; filename*=UTF-8''Meta%20leads.csv" });
    res.end([HEAD, ...rows].join('\r\n'));
  });
  await new Promise<void>((r) => google.listen(4597, '127.0.0.1', r));
  await sql.connect();
  owner = await createCoach('Mona Owner');
  agent = await createCoach('Ravi Agent');
  await sql.query(`UPDATE profiles SET account_id=$1, account_role='agent' WHERE user_id=$2`, [owner.accountId, agent.id]);
  await sql.query(`DELETE FROM accounts WHERE owner_user_id=$1`, [agent.id]);
  await sql.query(`UPDATE accounts SET default_currency='INR' WHERE id=$1`, [owner.accountId]);
  await sql.query(`SELECT ensure_enquiries_pipeline($1)`, [owner.accountId]);
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at) VALUES ($1,$2,$3,$4,'connected',now())`,
    [owner.id, owner.accountId, PNID, encrypt('e2e-token')],
  );
  const c = await sql.query(
    `INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES ($1,$2,'919811799999','Private Friend','whatsapp') RETURNING id`, [owner.id, owner.accountId]);
  friendChat = (await sql.query(
    `INSERT INTO conversations (user_id, account_id, contact_id, last_message_text, last_message_at) VALUES ($1,$2,$3,'See you at dinner',now()) RETURNING id`,
    [owner.id, owner.accountId, c.rows[0].id])).rows[0].id;
  await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text','See you at dinner','delivered')`, [friendChat]);
  browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
}, 180_000);

afterAll(async () => {
  report();
  await browser?.close();
  await sql.end();
  await new Promise((r) => google.close(r));
});

describe.skipIf(CLIENT_SITE)('the site without WhatsApp Web', () => {
  it('does not offer the sheet settings, and keeps its Inbox', async () => {
    const p = await page(owner);
    await p.goto(`${app()}/settings?tab=deals`);
    await p.getByText('Website form').first().waitFor();
    await p.waitForTimeout(1000);
    expect(await p.getByTestId('lead-sheets-card').count()).toBe(0);
    expect(await inboxLink(p).count()).toBe(1);
    expect((await owner.fetch('/api/lead-sheets', { method: 'POST', body: '{}' })).status).toBe(403);
    await snap(p, 'site-without-sheets', true);
  });
});

describe.runIf(CLIENT_SITE)('leads from a Google Sheet', () => {
  let p: Page;

  it('connects a pasted sheet and turns its rows into cards', async () => {
    p = await page(owner);
    await p.goto(`${app()}/settings?tab=deals`);
    await p.getByTestId('sheet-url').fill('https://example.com/not-a-sheet');
    await p.getByTestId('sheet-read').click();
    await p.getByTestId('sheet-problem').waitFor();
    await p.getByTestId('sheet-url').fill(SHEET);
    await p.getByTestId('sheet-read').click();
    await p.getByTestId('sheet-preview').waitFor();
    expect(await p.getByTestId('sheet-column-phone').inputValue()).toBe('phone_number');
    expect(await p.getByTestId('sheet-column-name').inputValue()).toBe('full_name');
    expect(await p.getByTestId('sheet-country-code').inputValue()).toBe('91');
    await p.getByTestId('sheet-preview').scrollIntoViewIfNeeded();
    await snap(p, 'settings-check-columns', true);
    await p.getByTestId('sheet-connect').click();
    await p.getByTestId('lead-sheet').waitFor();
    await expect.poll(() => p.getByTestId('lead-sheet-status').textContent()).toContain('3 cards added');
    expect(await p.getByTestId('lead-sheet-bad').textContent()).toContain('Row 5: Test Person, call me');
    await snap(p, 'settings-connected', true);
    ok('A pasted link is read, columns are recognised, 3 rows become cards and the row without a number is listed');

    await p.goto(`${app()}/boards`);
    for (const n of ['Asha Rao', 'Karan Shah', 'Divya Nair']) await card(p, n).waitFor();
    await snap(p, 'board-with-sheet-leads');
  });

  it('brings a new row in at the next check, once, with an alert', async () => {
    rows.push('l:5,2026-12-29,New Year offer,Winter form,Run 10 km,Neel Joshi,p:+919811700005,neel@example.com');
    expect(await (await cron()).json()).toMatchObject({ added: 1 });
    expect(await (await cron()).json()).toMatchObject({ synced: 0, added: 0 });
    await p.goto(`${app()}/boards`);
    await card(p, 'Neel Joshi').waitFor();
    const n = await sql.query(`SELECT title, body FROM notifications WHERE account_id=$1 AND type='sheet_lead'`, [owner.accountId]);
    expect(n.rows).toEqual([{ title: 'Neel Joshi', body: 'New Year offer' }]);
    await p.goto(`${app()}/notifications`);
    await p.getByText('New lead: Neel Joshi').first().waitFor();
    await snap(p, 'notifications');
    ok('A new row becomes a card at the next minute check, with one alert; a check with no change does nothing');
  });

  it("shows only leads' chats once the owner says so", async () => {
    await p.goto(`${app()}/boards`);
    await inboxLink(p).waitFor();
    await p.goto(`${app()}/settings?tab=deals`);
    await p.getByTestId('leads-only').click();
    await expect.poll(() => inboxLink(p).count()).toBe(0);
    await p.getByTestId('leads-only').scrollIntoViewIfNeeded();
    await snap(p, 'leads-only-on');

    await p.goto(`${app()}/inbox`);
    await p.waitForURL(/\/boards/);
    await p.goto(`${app()}/inbox?c=${friendChat}`);
    await p.waitForURL(/\/boards/);
    expect(await p.getByText('See you at dinner').count()).toBe(0);
    await p.goto(`${app()}/contacts`);
    await p.getByText('Asha Rao').first().waitFor();
    expect(await p.getByText('Private Friend').count()).toBe(0);
    await snap(p, 'contacts-without-private-chat');
    for (const who of [owner, agent]) {
      const r = await who.db.from('messages').select('id').eq('conversation_id', friendChat);
      expect(r.data).toEqual([]);
    }
    ok('The Inbox is gone; a private chat on the same number opens from nowhere, for any role');
  });

  it('keeps a stranger who writes in out of sight, without a card', async () => {
    expect((await stranger('919811788888', 'Cousin Raj', 'Call me tonight')).status).toBe(200);
    await expect.poll(async () => (await sql.query(`SELECT count(*)::int n FROM messages WHERE content_text='Call me tonight'`)).rows[0].n, { timeout: 15_000 }).toBe(1);
    await new Promise((r) => setTimeout(r, 1500));
    expect((await sql.query(`SELECT d.id FROM deals d JOIN contacts c ON c.id=d.contact_id WHERE c.phone LIKE '%9811788888'`)).rows).toEqual([]);
    expect((await sql.query(`SELECT id FROM notifications WHERE account_id=$1 AND type LIKE 'new_%'`, [owner.accountId])).rows).toEqual([]);
    ok('A stranger writing in is saved, with no card and no alert');
  });

  it('opens the chat of a lead who never wrote, from the card', async () => {
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: 'Open Asha Rao', exact: true }).click();
    await p.getByTestId('enquiry-open-chat').waitFor();
    await snap(p, 'card-open-chat');
    await p.getByTestId('enquiry-open-chat').click();
    await p.waitForURL(/\/inbox\?c=/);
    await p.getByRole('heading', { name: 'Asha Rao' }).first().waitFor();
    expect(await p.getByText('Private Friend').count()).toBe(0);
    await snap(p, 'chat-from-card');
    await p.getByTestId('thread-back').click();
    await p.waitForURL(/\/boards/);

    const res = await stranger('919811700001', 'Asha Rao', 'Yes, tell me about the plan');
    expect(res.status).toBe(200);
    await expect.poll(async () => (await sql.query(`SELECT count(*)::int n FROM messages WHERE content_text LIKE 'Yes, tell me%'`)).rows[0].n, { timeout: 15_000 }).toBe(1);
    await p.goto(`${app()}/boards`);
    await card(p, 'Yes, tell me about the plan').waitFor();
    await p.getByRole('button', { name: 'Open Asha Rao', exact: true }).click();
    await p.getByTestId('enquiry-open-chat').click();
    await p.getByText('Yes, tell me about the plan').first().waitFor();
    await snap(p, 'chat-with-reply');
    ok("A chat opens from the card even when the lead never wrote; their reply lands in it and on the card");
  });

  it('gives an agent the chat of a card assigned to them', async () => {
    await sql.query(
      `UPDATE deals SET assigned_to=(SELECT id FROM profiles WHERE user_id=$1) WHERE title='Karan Shah' AND account_id=$2`, [agent.id, owner.accountId]);
    const a = await page(agent);
    await a.goto(`${app()}/boards`);
    await a.getByRole('button', { name: 'Open Karan Shah', exact: true }).click();
    await a.getByTestId('enquiry-open-chat').click();
    await a.waitForURL(/\/inbox\?c=/);
    await a.getByRole('heading', { name: 'Karan Shah' }).first().waitFor();
    await a.context().close();
    ok('An agent opens the chat of a card assigned to them');
  });

  it('adds a hidden person by hand as if new', async () => {
    const r = await owner.fetch('/api/lead-sheets');
    expect(r.status).toBe(200);
    expect((await agent.fetch('/api/lead-sheets')).status).toBe(403);
    await p.goto(`${app()}/contacts`);
    await p.getByRole('button', { name: /add contact/i }).first().click();
    const dialog = p.getByRole('dialog');
    await dialog.locator('input[type="tel"], input[id*="phone"]').first().fill('+919811799999');
    await dialog.locator('input[id*="name"]').first().fill('Gym Partner');
    await dialog.getByRole('button', { name: /^(add|create|save)/i }).last().click();
    await p.getByText('Gym Partner').first().waitFor();
    expect(await p.getByText('Private Friend').count()).toBe(0);
    ok('Adding a hidden number by hand works and does not say it was known');
  });

  it('says so when the sheet stops being shared', async () => {
    shared = false;
    await cron();
    await p.goto(`${app()}/settings?tab=deals`);
    await p.getByTestId('lead-sheet-error').waitFor();
    await snap(p, 'settings-not-shared', true);
    shared = true;
    await p.getByTestId('lead-sheet-check').click();
    await expect.poll(() => p.getByTestId('lead-sheet-error').count()).toBe(0);
    ok('A sheet that stops being shared is reported in Settings and recovers');
  });

  it('works on a phone', async () => {
    const m = await page(owner, true);
    await m.goto(`${app()}/settings?tab=deals`);
    await m.getByTestId('lead-sheet').waitFor();
    expect(await sidewaysOverflow(m)).toEqual({ main: 0, document: 0 });
    const small = await m.getByTestId('lead-sheets-card').locator('button, select, a[href]').evaluateAll((els) =>
      els.filter((e) => e.getAttribute('role') !== 'switch' && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 120)));
    expect(small).toEqual([]);
    await snap(m, 'phone-settings', true);
    await m.goto(`${app()}/boards`);
    await m.getByRole('button', { name: 'Open Asha Rao', exact: true }).click();
    await m.getByTestId('enquiry-open-chat').click();
    await m.getByText('Yes, tell me about the plan').first().waitFor();
    await snap(m, 'phone-chat');
    await m.getByTestId('thread-back').click();
    await m.waitForURL(/\/boards/);
    ok('Phone: no sideways scroll, 44px buttons, chat opens from the card and goes back to the board');
    expect(errors).toEqual([]);
  });
});
