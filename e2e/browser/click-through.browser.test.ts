// A real browser (Chromium, through Playwright) clicking through every
// screen of the production build, the way a coach and their client would:
// sign-in pages, the Boards screen's Opportunity board (opening a card's
// chat, editing its stages, returning leads), Make client, the Clients list, a
// client's profile and its tabs, the client's own check-in link on a
// phone (answers and three photos), reviewing it under Check-ins, the
// food diary, Inbox, Contacts, Boards, Settings and light mode.
//
// Every step saves a screenshot to e2e-screenshots/ and a line to
// e2e-screenshots/report.md. Any uncaught error in the page fails the run.
//
// Runs against the same stack as the other e2e tests (e2e/global-setup.ts:
// fresh Postgres, local AWS fakes, `next start`). Needs Chromium:
//   npx playwright install --with-deps chromium
//   npm run test:browser
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';
import sharp from 'sharp';

import { encrypt } from '@/lib/whatsapp/encryption';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots');
const DESKTOP = { width: 1440, height: 900 };
const PHONE_VIEWPORT = { width: 390, height: 844 };

const PHONE = `9198${String(Date.now()).slice(-8)}`;
const NAME = 'Riya Sharma';
const PNID = `e2e-pnid-${randomUUID().slice(0, 8)}`;

let browser: Browser;
let desk: BrowserContext;
let page: Page;
let coach: Coach;
const sql = pgClient();
const report: string[] = [];
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
let shot = 0;
let clientId = '';
let checkinLink = '';

async function snap(p: Page, name: string, note = '') {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  // Finish fades and colour changes first, so a menu or a picked answer looks as it settles.
  await p.screenshot({ path: path.join(OUT, file), fullPage: false, animations: 'disabled' });
  report.push(`| ${shot} | ${file} | ${p.url().replace(inject('e2e').app, '')} | ${note} |`);
  writeReport();
  console.log(`saved ${file}`);
  // A message that lost its value shows its raw placeholder, like "{value} kg".
  const text = await p.locator('body').innerText();
  expect(text.match(/\{[a-zA-Z]+\}/g) ?? [], `untranslated placeholder on ${file}`).toEqual([]);
  // The top bar names the page you are on, not always "Dashboard".
  const heading = HEADINGS.find(([re]) => re.test(new URL(p.url()).pathname));
  // The app's own top bar comes first; a page may have a header of its own further down.
  if (heading) await expect(p.locator('header h1').first().innerText()).resolves.toBe(heading[1]);
}

const HEADINGS: [RegExp, string][] = [
  [/^\/boards/, 'Boards'],
  [/^\/clients/, 'Clients'],
  [/^\/check-ins/, 'Check-ins'],
  [/^\/dashboard/, 'Dashboard'],
  [/^\/inbox/, 'Inbox'],
  [/^\/contacts/, 'Contacts'],
];

/** At least `min` images matching `selector` have actually loaded (not broken or blank). */
async function expectImagesLoaded(p: Page, selector: string, min: number) {
  await expect
    .poll(
      () => p.locator(selector).evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth > 0).length),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(min);
}

function writeReport(extra: string[] = []) {
  writeFileSync(path.join(OUT, 'report.md'), ['| # | Screenshot | Page | What it shows |', '|---|---|---|---|', ...report, ...extra].join('\n') + '\n');
}

/** Presigned S3 URLs (virtual-hosted, to the local fake or real S3) go to the fake, with CORS. */
async function routeS3(route: Route) {
  const req = route.request();
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, PUT, HEAD',
    'access-control-allow-headers': '*',
  };
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors, body: '' });
  const u = new URL(req.url());
  const bucket = u.hostname.split('.')[0];
  const target = `${inject('e2e').fake}/${bucket}${u.pathname}${u.search}`;
  const res = await route.fetch({ url: target });
  return route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
}

async function watch(ctx: BrowserContext) {
  await ctx.route(/^https?:\/\/[^/]+\.(localhost:\d+|s3[.-][^/]*amazonaws\.com)\//, routeS3);
  // Nothing in the browser may reach a real third party either.
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => pageErrors.push(`${p.url()}: ${e.message}`));
    p.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`${p.url()}: ${m.text().slice(0, 300)}`);
    });
  });
}

function signIn(ctx: BrowserContext, who: Coach) {
  const cookies = who.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  });
  return ctx.addCookies(cookies);
}

async function photo(color: string, label: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" font-size="64" text-anchor="middle" fill="#fff" font-family="sans-serif">${label}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

async function whatsappMessage(text: string, from = PHONE, name = NAME, atSeconds = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [{ from, id: `wamid.${randomUUID()}`, timestamp: String(atSeconds), type: 'text', text: { body: text } }],
    } }] }],
  });
  const sig = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  const res = await fetch(new URL('/api/whatsapp/webhook', inject('e2e').app), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
    body,
  });
  expect(res.status).toBe(200);
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  coach = await createCoach('Asha Verma');
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [coach.id, coach.accountId, PNID, encrypt('e2e-token-meta-will-refuse')]
  );

  // Three people message the coach on WhatsApp; each opens an enquiry.
  await whatsappMessage('Hi, how much is your 12 week coaching?');
  await whatsappMessage('Also, do you do diet plans?');
  await whatsappMessage('Hello! Saw your reel, is there a women only batch?', '919811112222', 'Karan Mehta');
  await whatsappMessage('Can we talk tomorrow evening?', '919822223333', 'Neha Rao');

  // Two clients already being coached, so the Clients page isn't empty.
  for (const [phone, name, pkg, weeksAgo] of [
    ['919833334444', 'Arjun Nair', 'Strength 8 weeks', 6],
    ['919844445555', 'Meera Iyer', '12-week fat loss', 1],
  ] as const) {
    const c = await coach.db.from('contacts').insert({ user_id: coach.id, account_id: coach.accountId, phone, name }).select('id').single();
    const start = new Date(Date.now() - weeksAgo * 7 * 86_400_000).toISOString().slice(0, 10);
    const res = await coach.fetch('/api/coaching/clients', json({
      contactId: (c.data as { id: string }).id, packageName: pkg, startDate: start, lengthWeeks: name.startsWith('Arjun') ? 8 : 12,
      checkinWeekday: 1, checkinTime: '09:00', goal: 'Get stronger', startWeightKg: 80, goalWeightKg: 74, sendWelcome: false,
    }));
    expect(res.status).toBe(201);
  }

  browser = await chromium.launch();
  // The coach's laptop is set to another time zone on purpose: every time shown
  // must follow the account's coaching time zone (India), not the browser's.
  desk = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark', timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'] });
  await watch(desk);
  page = await desk.newPage();
}, 180_000);

afterAll(async () => {
  writeReport([
    '', `Uncaught page errors: ${pageErrors.length}`, ...pageErrors.map((e) => `- ${e}`),
    '', `Console errors (informational): ${consoleErrors.length}`, ...consoleErrors.slice(0, 50).map((e) => `- ${e}`),
  ]);
  await browser?.close();
  await sql.end();
});

describe('before signing in', () => {
  it('shows the Pushup CRM sign-in page', async () => {
    await page.goto(`${inject('e2e').app}/login`);
    await expect(page.title()).resolves.toMatch(/Pushup CRM/);
    await page.getByText('Sign in to Pushup CRM').first().waitFor();
    await snap(page, 'sign-in', 'Sign-in page with the new logo and colours');
  });

  it('shows the sign-up page', async () => {
    await page.goto(`${inject('e2e').app}/signup`);
    await page.getByRole('button').first().waitFor();
    await snap(page, 'sign-up', 'Create account page');
  });
});

describe('a coach, signed in', () => {
  beforeAll(async () => {
    await signIn(desk, coach);
  });

  it('opens the dashboard with the Pushup sidebar', async () => {
    await page.goto(`${inject('e2e').app}/dashboard`);
    await page.getByRole('link', { name: /Boards/ }).first().waitFor();
    await expect(page.getByRole('link', { name: /Clients/ }).first().isVisible()).resolves.toBe(true);
    // Enquiries and Pipelines became one Boards entry.
    await expect(page.locator('aside a[href="/enquiries"], aside a[href="/pipelines"]').count()).resolves.toBe(0);
    await snap(page, 'dashboard', 'Dashboard, sidebar with Sales and Coaching groups');
  });

  it('shows new WhatsApp chats on the Opportunity board', async () => {
    await page.getByRole('link', { name: /Boards/ }).first().click();
    await page.waitForURL(/\/boards/);
    // Boards opens on the Opportunity tab.
    await expect(page.getByTestId('board-tab-opportunity').getAttribute('aria-selected')).resolves.toBe('true');
    await expect(page.getByTestId('board-tab-opportunity').innerText()).resolves.toMatch(/^Opportunity/);
    await page.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await page.getByText('Karan Mehta').first().waitFor();
    // All six columns fit on a laptop screen, and nobody's name is cut short.
    const lost = await page.getByRole('heading', { name: 'Lost', exact: true }).boundingBox();
    expect(lost && lost.x + lost.width).toBeLessThanOrEqual(DESKTOP.width);
    for (const who of [NAME, 'Karan Mehta', 'Neha Rao']) {
      const cut = await page.getByText(who, { exact: true }).first().evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(cut, `${who}'s name is cut short on the board`).toBe(false);
    }
    await snap(page, 'enquiries-board', 'Boards, Opportunity tab: the three people who messaged, in New');
  });

  it('opens an enquiry card to see the chat: what was answered and what was not', async () => {
    await page.getByRole('button', { name: `Open ${NAME}`, exact: true }).click();
    const sheet = page.locator('[data-testid="enquiry-detail"]');
    await sheet.getByText('Latest messages').first().waitFor();
    await sheet.getByText('Hi, how much is your 12 week coaching?').waitFor({ timeout: 15_000 });
    await sheet.getByText('Also, do you do diet plans?').waitFor();
    await sheet.getByText('2 messages are waiting for your reply').waitFor();
    await expect(sheet.getByText('Not answered').count()).resolves.toBe(2);
    await snap(page, 'enquiry-detail', `Tapping ${NAME}'s card: her latest messages, both still waiting for a reply`);
    await sheet.getByRole('link', { name: 'Open chat in Inbox' }).click();
    await page.waitForURL(/\/inbox\?c=/);
    await page.getByText('Also, do you do diet plans?').first().waitFor({ timeout: 20_000 });
    await snap(page, 'enquiry-to-inbox', 'Open chat in Inbox goes straight to her chat');
    await page.goto(`${inject('e2e').app}/boards`);
    await page.getByText(NAME).first().waitFor({ timeout: 20_000 });
  });

  it('lets the admin add, rename, reorder and delete stages', async () => {
    await page.getByRole('button', { name: 'Edit stages' }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await sheet.getByText('Edit stages').first().waitFor();
    // New, Won and Lost are built in: they can be renamed but not deleted.
    for (const fixed of ['New', 'Won', 'Lost']) {
      await expect(sheet.getByRole('button', { name: `Delete ${fixed}`, exact: true }).count()).resolves.toBe(0);
    }
    await snap(page, 'stages-editor', 'Edit stages: every column; New, Won and Lost can move but not be deleted');
    await sheet.getByRole('textbox', { name: 'New stage name' }).fill('Trial week');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await sheet.getByRole('textbox', { name: 'Name of Call booked' }).fill('Discovery call');
    await sheet.getByRole('button', { name: 'Move Trial week left', exact: true }).click();
    await sheet.getByRole('button', { name: 'Delete Replied', exact: true }).click();
    await sheet.getByText('This stage will be deleted when you save.').waitFor();
    await snap(page, 'stages-edited', 'Added Trial week, moved it left, renamed Call booked, deleting Replied');
    await sheet.getByRole('button', { name: 'Save stages' }).click();
    await page.getByText('Stages saved').first().waitFor({ timeout: 15_000 });
    await sheet.waitFor({ state: 'detached' });
    await expect
      .poll(() => page.locator('section h2').allInnerTexts(), { timeout: 15_000 })
      .toEqual(['New', 'Discovery call', 'Trial week', 'Payment pending', 'Won', 'Lost']);
    await snap(page, 'stages-saved', 'The board with the new columns: Discovery call, Trial week, no Replied');
  });

  it('moves the cards out of a stage before deleting it', async () => {
    await page.getByRole('button', { name: 'Actions for Neha Rao', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move to' }).click();
    await page.getByRole('menuitem', { name: 'Trial week' }).click();
    await page.getByText('Moved Neha Rao to Trial week').first().waitFor();
    await page.getByRole('button', { name: 'Edit stages' }).click();
    const sheet = page.locator('[data-slot="sheet-content"]');
    await sheet.getByRole('button', { name: 'Delete Trial week', exact: true }).click();
    await sheet.getByText('Move its 1 enquiry to').waitFor();
    await sheet.getByRole('combobox').selectOption({ label: 'New' });
    await snap(page, 'stage-delete-move', 'Deleting Trial week asks where its enquiry goes');
    await sheet.getByRole('button', { name: 'Save stages' }).click();
    await page.getByText('Stages saved').first().waitFor({ timeout: 15_000 });
    await sheet.waitFor({ state: 'detached' });
    await expect
      .poll(() => page.locator('section h2').allInnerTexts(), { timeout: 15_000 })
      .toEqual(['New', 'Discovery call', 'Payment pending', 'Won', 'Lost']);
    await page.getByRole('region', { name: 'New' }).getByText('Neha Rao').waitFor();
    await snap(page, 'stage-deleted', 'Trial week is gone and Neha is back in New');
  });

  it('opens the actions menu on an enquiry', async () => {
    await page.getByRole('button', { name: `Actions for ${NAME}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Make client' }).waitFor();
    await snap(page, 'enquiry-menu', 'Card menu: open chat, make client, move to, mark as lost');
  });

  it('makes the enquiry a client from the form', async () => {
    await page.getByRole('menuitem', { name: 'Make client' }).click();
    await page.locator('#mc-package').fill('12-week fat loss');
    await page.locator('#mc-goal').fill('Lose 6 kg before the wedding');
    await page.locator('#mc-sw').fill('74');
    await page.locator('#mc-gw').fill('68');
    // The switch's id sits on a hidden input; click the visible switch itself.
    const send = page.getByRole('switch', { name: 'Send it on WhatsApp now' });
    if ((await send.getAttribute('aria-checked')) === 'true') await send.click();
    await expect(send.getAttribute('aria-checked')).resolves.toBe('false');
    await snap(page, 'make-client-form', 'Make client form, filled in');
    await page.getByRole('button', { name: 'Make client', exact: true }).click();
    await page.getByText(`${NAME} is now a client`).first().waitFor({ timeout: 20_000 });
    await page.locator('[data-slot="sheet-content"]').waitFor({ state: 'detached' });
    await snap(page, 'made-client', 'Riya moved to Won, with the "is now a client" message');
    const row = await sql.query(`SELECT c.id FROM coaching_clients c JOIN contacts k ON k.id = c.contact_id WHERE k.account_id = $1 AND k.name = $2`, [coach.accountId, NAME]);
    clientId = row.rows[0]?.id;
    expect(clientId).toBeTruthy();
  });

  it('marks another enquiry as lost with a reason', async () => {
    await page.getByRole('button', { name: 'Actions for Karan Mehta', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Mark as lost' }).click();
    await page.getByText('Why didn\'t Karan Mehta sign up?').waitFor();
    await page.getByText('Too expensive').click();
    await snap(page, 'lost-reason', 'Asking why Karan did not sign up');
    await page.getByRole('button', { name: 'Mark as lost' }).last().click();
    await page.getByText('Karan Mehta moved to Lost').first().waitFor();
  });

  it('puts a returning lead back in New, but not someone just marked lost', async () => {
    const DEV = '919855556666';
    const openDeals = async (phone: string) =>
      Number((await sql.query(
        `SELECT count(*) FROM deals d JOIN contacts c ON c.id = d.contact_id
         WHERE c.account_id = $1 AND c.phone = $2 AND d.status = 'open'`,
        [coach.accountId, phone],
      )).rows[0].count);
    const stored = async (text: string) =>
      Number((await sql.query(
        `SELECT count(*) FROM messages m JOIN conversations v ON v.id = m.conversation_id
         WHERE v.account_id = $1 AND m.content_text = $2`,
        [coach.accountId, text],
      )).rows[0].count);
    // Someone whose old chat has no enquiry (it came before the board
    // existed) writes again: their card appears in New. The webhook
    // answers before it finishes, so wait for each step in the database.
    await whatsappMessage('Hi, I messaged months ago', DEV, 'Dev Kapoor');
    await expect.poll(() => openDeals(DEV), { timeout: 15_000 }).toBe(1);
    await sql.query(
      `DELETE FROM deals d USING contacts c WHERE d.contact_id = c.id AND c.account_id = $1 AND c.phone = $2`,
      [coach.accountId, DEV],
    );
    await whatsappMessage('Are you taking new clients in January?', DEV, 'Dev Kapoor');
    await expect.poll(() => openDeals(DEV), { timeout: 15_000 }).toBe(1);
    // Karan was marked lost a moment ago; his "thanks anyway" doesn't reopen him.
    await whatsappMessage('Ok thanks anyway', '919811112222', 'Karan Mehta');
    await expect.poll(() => stored('Ok thanks anyway'), { timeout: 15_000 }).toBe(1);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await openDeals('919811112222')).toBe(0);
    await page.reload();
    await page.getByRole('region', { name: 'New' }).getByText('Dev Kapoor').waitFor({ timeout: 20_000 });
    await page.getByRole('region', { name: 'Lost' }).getByText('Karan Mehta').waitFor();
    await expect(page.getByRole('region', { name: 'New' }).getByText('Karan Mehta').count()).resolves.toBe(0);
    await snap(page, 'returning-lead', 'Dev wrote again and is back in New; Karan stays in Lost');
  });

  it('lists clients with whoever needs the coach at the top', async () => {
    await page.getByRole('link', { name: /^Clients/ }).first().click();
    await page.waitForURL(/\/clients$/);
    await page.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await page.getByText('Arjun Nair').first().waitFor();
    await snap(page, 'clients-list', 'Clients list: status, week, check-ins, weight, meals, next check-in');
  });

  it('opens a client profile and each tab', async () => {
    await page.getByText(NAME).first().click();
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}/);
    await page.getByRole('tab', { name: 'Overview' }).waitFor();
    await snap(page, 'client-overview', 'Client profile: package, goal, weight, check-ins');
    for (const [tab, name] of [['Check-ins', 'client-checkins'], ['Food diary', 'client-food'], ['Progress photos', 'client-progress']]) {
      await page.getByRole('tab', { name: tab }).click();
      await page.waitForTimeout(400);
      await snap(page, name, `Client profile, ${tab} tab`);
    }
    await page.getByRole('tab', { name: 'Overview' }).click();
  });

  it('creates this week\'s check-in link', async () => {
    await page.getByRole('button', { name: /Send check-in/ }).click();
    await page.getByRole('menuitem', { name: 'Copy the link only' }).waitFor();
    await snap(page, 'send-checkin-menu', 'Send check-in: on WhatsApp now, or copy the link');
    await page.getByRole('menuitem', { name: 'Copy the link only' }).click();
    await page.waitForTimeout(1000);
    // The link the coach pastes into WhatsApp comes from the clipboard itself.
    await expect.poll(async () => (checkinLink = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')), { timeout: 10_000 }).toMatch(/\/c\/[\w-]+$/);
    expect(checkinLink).toMatch(/\/c\/[\w-]+$/);
    await snap(page, 'checkin-link-copied', 'Link copied for pasting into WhatsApp');
  });
});

describe('the client, on their phone, from the link', () => {
  let phone: Page;

  beforeAll(async () => {
    const ctx = await browser.newContext({ viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
    await watch(ctx);
    phone = await ctx.newPage();
  });

  it('opens the check-in without signing in', async () => {
    const token = new URL(checkinLink).pathname.split('/').pop();
    await phone.goto(`${inject('e2e').app}/c/${token}`);
    await phone.getByRole('button', { name: 'Start' }).waitFor({ timeout: 20_000 });
    await snap(phone, 'phone-checkin-start', 'Client\'s check-in page on a phone');
  });

  it('answers every question', async () => {
    await phone.getByRole('button', { name: 'Start' }).click();
    for (let i = 0; i < 25; i++) {
      if (await phone.getByText('Progress photos').first().isVisible().catch(() => false)) break;
      const radios = phone.getByRole('radio');
      const text = phone.locator('textarea:visible, input[inputmode="decimal"]:visible');
      if (await radios.count()) {
        const n = await radios.count();
        await radios.nth(Math.min(n - 1, n > 5 ? 6 : 1)).click();
      } else if (await text.count()) {
        const isNumber = (await text.first().getAttribute('inputmode')) === 'decimal';
        await text.first().fill(isNumber ? '72.4' : 'Felt strong this week, hit every session');
      }
      if (i === 1 || i === 3) await snap(phone, `phone-question-${i + 1}`, `Question ${i + 1}, one at a time`);
      await phone.getByRole('button', { name: 'Next' }).click();
      await phone.waitForTimeout(300);
    }
    await phone.getByText('Progress photos').first().waitFor();
  });

  it('adds front, side and back photos', async () => {
    const files = phone.locator('input[type="file"]');
    const colors: Record<string, string> = { front: '#0e7c8a', side: '#5bc6d4', back: '#30343d' };
    const count = await files.count();
    expect(count).toBe(3);
    for (let i = 0; i < count; i++) {
      const slot = ['front', 'side', 'back'][i];
      await files.nth(i).setInputFiles({ name: `${slot}.jpg`, mimeType: 'image/jpeg', buffer: await photo(colors[slot], slot.toUpperCase()) });
      await phone.getByText('Uploading…').waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {});
    }
    await phone.waitForTimeout(800);
    await expect(phone.getByText('That photo didn\'t upload').count()).resolves.toBe(0);
    await snap(phone, 'phone-photos', 'Three progress photos added');
    await phone.getByRole('button', { name: 'Next' }).click();
  });

  it('sends it to the coach', async () => {
    await phone.locator('#client-note').fill('Missed one workout, back on track');
    await snap(phone, 'phone-note', 'Optional note for the coach');
    await phone.getByRole('button', { name: 'Send to my coach' }).click();
    await phone.getByText('Thanks, Riya!').waitFor({ timeout: 20_000 });
    await snap(phone, 'phone-done', 'Sent: thank-you screen');
  });
});

describe('the coach reviews it', () => {
  it('shows it under Check-ins to review, with the photos', async () => {
    await page.goto(`${inject('e2e').app}/check-ins`);
    await page.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await page.getByText(NAME).first().click();
    await page.getByText('Missed one workout, back on track').waitFor();
    await page.locator('img[alt*="photo, week"]').first().waitFor();
    await expectImagesLoaded(page, 'img[alt*="photo, week"]', 3);
    // Shown on India time, the same clock as the food diary, though the laptop is on New York time.
    const sub = await sql.query(`SELECT submitted_at FROM checkin_submissions WHERE client_id = $1`, [clientId]);
    const clock = new Date(sub.rows[0].submitted_at).toLocaleString('en', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    await expect(page.locator('main').innerText()).resolves.toContain(clock);
    await snap(page, 'checkin-review', 'Check-in with answers, last week, photos and the client\'s note');
  });

  it('marks it reviewed with feedback', async () => {
    await page.getByPlaceholder(/Great week!/).fill('Great week, Riya. Keep protein high and add a 20-minute walk after dinner.');
    await page.getByRole('button', { name: 'Mark reviewed only' }).click();
    await page.getByText('Marked as reviewed').first().waitFor();
    await snap(page, 'checkin-reviewed', 'Marked reviewed');
    const row = await sql.query(`SELECT status, feedback FROM checkin_submissions WHERE client_id = $1`, [clientId]);
    expect(row.rows[0]).toMatchObject({ status: 'reviewed' });
    // The count beside Check-ins in the menu clears at once.
    await expect.poll(() => page.getByRole('link', { name: /^Check-ins/ }).first().innerText(), { timeout: 5_000 }).toBe('Check-ins');
  });

  it('lines the photos up week by week under Progress photos', async () => {
    await page.goto(`${inject('e2e').app}/clients/${clientId}`);
    await page.getByRole('tab', { name: 'Progress photos' }).click();
    await page.getByText('Week 1').first().waitFor();
    await expectImagesLoaded(page, 'img[alt*="photo, week"]', 3);
    await snap(page, 'client-progress-photos', 'Progress photos: front, side and back from the check-in, by week');
  });

  it('shows meal photos in the food diary', async () => {
    // Two meal photos, as if Riya had sent them on WhatsApp today.
    for (const [meal, color] of [['breakfast', '#c7742a'], ['lunch', '#4f8a3a']]) {
      const key = `${coach.accountId}/whatsapp-media/${randomUUID()}.jpg`;
      await fetch(`${inject('e2e').fake}/${'e2e-media'}/${key}`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array(await photo(color, meal.toUpperCase())) });
      await sql.query(
        `INSERT INTO food_log_entries (account_id, client_id, log_date, meal, storage_key, mime_type, taken_at)
         VALUES ($1, $2, (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, $4, 'image/jpeg', now())`,
        // Stored the way a WhatsApp photo is: as the app's own file address.
        [coach.accountId, clientId, meal, `/api/storage/files/${key}`]
      );
    }
    await page.goto(`${inject('e2e').app}/clients/${clientId}`);
    await page.getByRole('tab', { name: 'Food diary' }).click();
    await page.getByText('Breakfast').first().waitFor();
    await expectImagesLoaded(page, '[role="tabpanel"] img, main img', 2);
    await snap(page, 'food-diary', 'Food diary: meal photos sorted by meal');
  });
});

describe('the rest of the CRM', () => {
  for (const [route, name, note, ready] of [
    ['/inbox', 'inbox', 'Inbox with the WhatsApp chats', NAME],
    ['/contacts', 'contacts', 'Contacts', 'Karan Mehta'],
    ['/pipelines', 'pipelines', 'The old Pipelines link opens Boards (Opportunity tab, + Add board)', 'Add board'],
    ['/notifications', 'notifications', 'Notifications', null],
    ['/broadcasts', 'broadcasts', 'Broadcasts', null],
    ['/automations', 'automations', 'Automations', null],
    ['/settings?tab=appearance', 'settings-appearance', 'Settings, Appearance: Pushup theme first and selected', 'Pushup'],
    ['/settings?tab=coaching', 'settings-coaching', 'Settings, Coaching: check-in day, food diary, alerts, questions', 'Weekly check-ins'],
  ] as const) {
    it(`opens ${route}`, async () => {
      await page.goto(`${inject('e2e').app}${route}`);
      if (ready) await page.getByText(ready).first().waitFor({ timeout: 20_000 });
      else await page.waitForLoadState('networkidle');
      await snap(page, name, note);
    });
  }

  it('opens a chat in the inbox', async () => {
    await page.goto(`${inject('e2e').app}/inbox`);
    await page.getByText(NAME).first().click();
    await page.getByText('Hi, how much is your 12 week coaching?').first().waitFor({ timeout: 20_000 });
    await snap(page, 'inbox-chat', 'A WhatsApp chat open in the inbox');
  });

  it('keeps chat bubbles with long links inside the screen on a phone and a tablet', async () => {
    const link = 'https://crm.example.com/join/Bp4h2TeBLY8S4OWJmTuvpB_FdF7lUr0lOUQ4iXyZqW8rT2mN5vK9';
    await whatsappMessage(`Here is the form ${link} please check`);
    // A reply from the coach, so the right-hand (sent) bubble is checked too.
    await sql.query(
      `INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status)
       SELECT c.id, 'agent', 'text', $1, 'delivered'
         FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
        WHERE ct.phone = $2 AND ct.account_id = $3`,
      [`You have been invited to join as admin. Open this link (valid for 7 days): ${link}`, PHONE, coach.accountId]
    );
    await page.goto(`${inject('e2e').app}/inbox`);
    await page.getByText(NAME).first().click();
    await page.waitForURL(/[?&]c=/);
    const chatUrl = page.url();
    try {
    for (const [size, name, note] of [
      [{ width: 390, height: 844 }, 'inbox-chat-phone', 'Chat on a phone: long links wrap inside their bubbles'],
      [{ width: 820, height: 1180 }, 'inbox-chat-tablet', 'Chat on a tablet: long links wrap inside their bubbles'],
    ] as const) {
      await page.setViewportSize(size);
      await page.goto(chatUrl);
      // Wait for both bubbles in the open chat (the chat list's preview of the
      // same text is hidden on a phone, so match the links in the bubbles).
      const links = page.locator('.rounded-2xl a[href*="/join/"]');
      await expect.poll(() => links.count(), { timeout: 20_000 }).toBe(2);
      await links.last().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(300);
      // Every link sits fully inside the window and inside its own bubble.
      const boxes = await links.evaluateAll((els) =>
        els.map((a) => {
          const r = a.getBoundingClientRect();
          const bubble = a.closest('.rounded-2xl')!.getBoundingClientRect();
          return { left: Math.min(r.left, bubble.left), right: Math.max(r.right, bubble.right), lines: a.getClientRects().length };
        })
      );
      expect(boxes.length, `links on ${name}`).toBeGreaterThanOrEqual(2);
      for (const b of boxes) {
        expect(b.left, `bubble starts on screen (${name})`).toBeGreaterThanOrEqual(0);
        expect(b.right, `bubble ends on screen (${name})`).toBeLessThanOrEqual(size.width);
      }
      // On a phone the link is too long for one line, so it must wrap.
      if (size.width < 500) expect(Math.max(...boxes.map((b) => b.lines))).toBeGreaterThan(1);
      // Each bubble stays inside its row's width cap, and the chat never scrolls sideways.
      const spill = await links.evaluateAll((els) =>
        els.map((a) => {
          const row = a.closest('.group\\/actions')!.getBoundingClientRect();
          const bubble = a.closest('.rounded-2xl')!.getBoundingClientRect();
          return Math.max(row.left - bubble.left, bubble.right - row.right);
        })
      );
      for (const s of spill) expect(s, `bubble wider than its row (${name})`).toBeLessThanOrEqual(1);
      const sideways = await links.first().evaluate((a) => {
        let el: HTMLElement | null = a.parentElement;
        while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
        return el ? el.scrollWidth - el.clientWidth : 0;
      });
      expect(sideways, `chat scrolls sideways (${name})`).toBeLessThanOrEqual(0);
      await links.last().scrollIntoViewIfNeeded();
      await snap(page, name, note);
    }
    } finally {
      await page.setViewportSize(DESKTOP);
    }
  });

  it('works in light mode too', async () => {
    await page.evaluate(() => localStorage.setItem('wacrm.mode', 'light'));
    await page.goto(`${inject('e2e').app}/clients`);
    await page.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await expect(page.locator('html').getAttribute('data-mode')).resolves.toBe('light');
    await snap(page, 'clients-light', 'Clients list in light mode');
    await page.goto(`${inject('e2e').app}/boards`);
    await page.getByText('Neha Rao').first().waitFor({ timeout: 20_000 });
    await snap(page, 'enquiries-light', 'Boards, Opportunity tab, in light mode');
    await page.evaluate(() => localStorage.setItem('wacrm.mode', 'dark'));
  });

  it('shows the hand cursor on everything you can click', async () => {
    const clickable = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="combobox"]:not(input), input[type="checkbox"], input[type="radio"]';
    const notPointer = () =>
      page.evaluate((sel) => {
        const bad: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
          const box = el.getBoundingClientRect();
          if (!box.width || !box.height) continue;
          if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
          const cursor = getComputedStyle(el).cursor;
          // A board card that can be dragged shows the grab hand on its own
          // main button (data-card-main) instead (boards part 3); every
          // other control inside a card keeps the hand.
          if (cursor === 'grab' && el.matches('[data-card-draggable] [data-card-main]')) continue;
          if (cursor !== 'pointer') {
            const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40);
            bad.push(`${el.tagName.toLowerCase()} "${label}": ${cursor}`);
          }
        }
        return bad;
      }, clickable);
    for (const [route, ready] of [
      ['/boards', 'Neha Rao'],
      ['/clients', NAME],
      ['/inbox', NAME],
      ['/contacts', 'Karan Mehta'],
      ['/settings?tab=coaching', 'Weekly check-ins'],
    ] as const) {
      await page.goto(`${inject('e2e').app}${route}`);
      await page.getByText(ready).first().waitFor({ timeout: 20_000 });
      expect(await notPointer(), `controls on ${route} without the hand cursor`).toEqual([]);
    }
    // Menu items too, which used to keep the arrow.
    await page.goto(`${inject('e2e').app}/boards`);
    await page.getByRole('button', { name: 'Actions for Neha Rao', exact: true }).click();
    await page.getByRole('menuitem').first().waitFor();
    expect(await notPointer(), 'menu items without the hand cursor').toEqual([]);
    await page.keyboard.press('Escape');
  });

  it('had no uncaught errors in any page', () => {
    expect(pageErrors).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The same coach on a phone. Every screen, menu and dialog the coach uses is
// opened at phone size with touch, screenshotted (phone-*.png), and every
// control on it is measured: anything you tap that is smaller than a
// fingertip (44 CSS pixels, Apple's and Google's minimum) is listed in
// e2e-screenshots/phone-taps.md.
// ---------------------------------------------------------------------------
const TAP_MIN = 44;
const tapAudit: string[] = [];
const tapSmall: Record<string, string[]> = {};

/** Every visible control on the page that is smaller than a fingertip. */
async function smallTargets(p: Page): Promise<string[]> {
  return p.evaluate((min) => {
    const sel =
      'button, a[href], select, summary, textarea, input:not([type="hidden"]), [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"]';
    const out: string[] = [];
    const seen = new Set<Element>();
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
      let r = el.getBoundingClientRect();
      // Screen-reader-only inputs behind a custom box: measure what you actually tap.
      if (r.width <= 2 || r.height <= 2) continue;
      // A box or switch inside a label is tapped through the whole label.
      const label = el.closest('label');
      if (label && (el.matches('input, [role="checkbox"], [role="switch"], [role="radio"]'))) {
        const lr = label.getBoundingClientRect();
        if (lr.height > r.height) r = lr;
      }
      // An invisible ::after that widens the tap area (small icons, switches, checkboxes).
      const after = getComputedStyle(el, '::after');
      if (after.content !== 'none' && after.position === 'absolute') {
        const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);
        // The box the ::after covers, joined with the element's own box.
        if (getComputedStyle(el).position !== 'static') {
          const left = Math.min(r.left, r.left + px(after.left));
          const top = Math.min(r.top, r.top + px(after.top));
          const right = Math.max(r.right, r.left + px(after.left) + px(after.width));
          const bottom = Math.max(r.bottom, r.top + px(after.top) + px(after.height));
          r = new DOMRect(left, top, right - left, bottom - top);
        }
      }
      // The link or button that stands for a whole card or row (the card opens it):
      // measure the card. Other controls inside the card are measured on their own.
      const surface = el.hasAttribute('data-tap-cover') ? el.closest('[data-tap-surface]') : null;
      if (surface) r = surface.getBoundingClientRect();
      // Hidden until hovered or long-pressed (message actions in a chat).
      let faded = false;
      for (let a: HTMLElement | null = el; a; a = a.parentElement) if (Number(getComputedStyle(a).opacity) === 0) faded = true;
      if (faded) continue;
      // Links inside a sentence are exempt (they flow with the text).
      if (el.tagName === 'A' && el.parentElement && /^(P|SPAN|LI)$/.test(el.parentElement.tagName) && (el.parentElement.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 15) continue;
      if (r.bottom < 0 || r.right < 0) continue;
      if (Math.round(r.height) < min || Math.round(r.width) < min) {
        const name = (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute('role') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        out.push(`${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  }, TAP_MIN);
}

function writeTapReport() {
  const lines = ['# Phone tap targets', '', `Anything you tap that is under ${TAP_MIN}x${TAP_MIN} CSS pixels, per screen, on a 390x844 phone.`, ''];
  for (const [screen, list] of Object.entries(tapSmall)) {
    lines.push(`## ${screen} (${list.length})`, ...list.map((l) => `- ${l}`), '');
  }
  lines.push('## Checks', ...tapAudit.map((l) => `- ${l}`));
  writeFileSync(path.join(OUT, 'phone-taps.md'), lines.join('\n') + '\n');
}

describe('on a phone', () => {
  let mob: BrowserContext;
  let phonePage: Page;
  const app = () => inject('e2e').app;

  async function look(name: string, note: string) {
    await phonePage.waitForLoadState('networkidle').catch(() => {});
    await phonePage.waitForTimeout(400);
    tapSmall[name] = await smallTargets(phonePage);
    writeTapReport();
    await snap(phonePage, `phone-${name}`, `Phone: ${note}`);
  }

  beforeAll(async () => {
    mob = await browser.newContext({ viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
    await watch(mob);
    await signIn(mob, coach);
    phonePage = await mob.newPage();
  });

  afterAll(async () => {
    writeTapReport();
    await mob?.close();
  });

  it('shows the dashboard and the menu', async () => {
    await phonePage.goto(`${app()}/dashboard`);
    await phonePage.getByRole('button', { name: 'Open menu' }).waitFor({ timeout: 20_000 });
    await look('dashboard', 'Dashboard');
    await phonePage.getByRole('button', { name: 'Open menu' }).tap();
    await phonePage.getByRole('link', { name: /Clients/ }).first().waitFor();
    await look('menu', 'The menu, opened from the top left');
    await phonePage.getByRole('link', { name: /Check-ins/ }).first().tap();
    await phonePage.waitForURL(/\/check-ins/);
  });

  it('shows Check-ins with the tabs row swipeable but no scroll bar', async () => {
    await phonePage.goto(`${app()}/check-ins`);
    const tabs = phonePage.getByRole('tablist').first();
    await tabs.waitFor({ timeout: 20_000 });
    const row = await tabs.evaluate((el) => ({
      scrollbar: getComputedStyle(el).scrollbarWidth,
      bar: (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight,
      swipe: el.scrollWidth > el.clientWidth,
    }));
    tapAudit.push(`Check-ins tabs: scrollbar-width ${row.scrollbar}, bar height ${row.bar}px, swipeable ${row.swipe}`);
    expect(row.scrollbar).toBe('none');
    expect(row.swipe).toBe(true);
    const tabHeights = await tabs.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(Math.min(...tabHeights)).toBeGreaterThanOrEqual(TAP_MIN);
    await look('check-ins', 'Check-ins, to review');
    await phonePage.getByRole('tab', { name: /Reviewed/ }).tap();
    await phonePage.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await phonePage.getByText(NAME).first().tap();
    await phonePage.getByRole('button', { name: /Back/ }).first().waitFor({ timeout: 20_000 });
    await look('check-in-open', `${NAME}'s reviewed check-in`);
  });

  it('adds a client by tapping their name or number', async () => {
    await phonePage.goto(`${app()}/clients`);
    await phonePage.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await look('clients', 'Clients list');
    await phonePage.getByRole('button', { name: 'Add client' }).first().tap();
    await phonePage.getByText('Who is the new client?').waitFor();
    await phonePage.getByText('919822223333').first().waitFor({ timeout: 20_000 });
    await look('add-client', 'Add client: pick who');
    await phonePage.getByText('919822223333').first().tap();
    const opened = await phonePage.getByRole('heading', { name: /Make .*client/i }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
    tapAudit.push(`Add client: tapping the phone number opens the client form: ${opened}`);
    expect(opened).toBe(true);
    if (opened) await look('add-client-form', 'Tapping the number opened the client form');
    await phonePage.keyboard.press('Escape');
  });

  it('opens a client profile', async () => {
    await phonePage.goto(`${app()}/clients/${clientId}`);
    await phonePage.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await look('client-profile', 'Client profile');
    for (const [tab, name] of [['Check-ins', 'client-checkins'], ['Food diary', 'client-food'], ['Progress photos', 'client-progress']] as const) {
      await phonePage.getByRole('tab', { name: tab }).tap();
      await phonePage.waitForTimeout(400);
      await look(name, `Client profile, ${tab} tab`);
    }
  });

  it('shows the Opportunity board, a card menu and a card', async () => {
    await phonePage.goto(`${app()}/boards`);
    await phonePage.getByText('Neha Rao').first().waitFor({ timeout: 20_000 });
    await look('enquiries', 'Boards, Opportunity tab');
    await phonePage.getByRole('button', { name: 'Actions for Neha Rao', exact: true }).tap();
    await phonePage.getByRole('menuitem').first().waitFor();
    await look('enquiry-menu', 'Card menu');
    await phonePage.keyboard.press('Escape');
    await phonePage.getByRole('button', { name: 'Open Neha Rao', exact: true }).tap();
    await phonePage.getByRole('dialog').first().waitFor();
    await look('enquiry-detail', 'Enquiry card opened');
    await phonePage.keyboard.press('Escape');
  });

  it('opens Edit stages and its colour picker', async () => {
    await phonePage.getByRole('dialog').first().waitFor({ state: 'hidden' }).catch(() => {});
    await phonePage.getByRole('button', { name: 'Edit stages' }).first().tap();
    const sheet = phonePage.getByRole('dialog').first();
    await sheet.getByText('Edit stages').first().waitFor();
    await look('stages-editor', 'Edit stages');
    await sheet.getByRole('button', { name: /colou?r/i }).first().tap();
    await sheet.getByRole('listbox').first().waitFor();
    await look('stages-colours', 'Stage colour picker');
    await phonePage.keyboard.press('Escape');
    await phonePage.keyboard.press('Escape');
  });

  it('shows the inbox and a chat', async () => {
    await phonePage.goto(`${app()}/inbox`);
    await phonePage.getByText(NAME).first().waitFor({ timeout: 20_000 });
    await look('inbox', 'Inbox');
    await phonePage.getByText(NAME).first().tap();
    await phonePage.waitForURL(/[?&]c=/);
    await phonePage.getByText('Hi, how much is your 12 week coaching?').first().waitFor({ timeout: 20_000 });
    await look('inbox-chat', 'A chat');
  });

  for (const [route, name, note, ready] of [
    ['/contacts', 'contacts', 'Contacts', 'Karan Mehta'],
    ['/pipelines', 'pipelines', 'Old Pipelines link: lands on Boards', 'Add board'],
    ['/notifications', 'notifications', 'Notifications', null],
    ['/broadcasts', 'broadcasts', 'Broadcasts', null],
    ['/automations', 'automations', 'Automations', null],
    ['/flows', 'flows', 'Flows', null],
    ['/agents', 'agents', 'AI agents', null],
    ['/settings', 'settings', 'Settings', null],
    ['/settings?tab=coaching', 'settings-coaching', 'Settings, Coaching', 'Weekly check-ins'],
    ['/settings?tab=appearance', 'settings-appearance', 'Settings, Appearance', 'Pushup'],
    ['/settings?tab=members', 'settings-members', 'Settings, Members', null],
    ['/settings?tab=profile', 'settings-profile', 'Settings, Profile', null],
  ] as const) {
    it(`shows ${route}`, async () => {
      await phonePage.goto(`${app()}${route}`);
      if (ready) await phonePage.getByText(ready).first().waitFor({ timeout: 20_000 });
      await look(name, note);
    });
  }

  it('shows the sign-in page', async () => {
    const out = await browser.newContext({ viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark' });
    const p = await out.newPage();
    await p.goto(`${app()}/login`);
    await p.getByText('Sign in to Pushup CRM').first().waitFor();
    tapSmall['sign-in'] = await smallTargets(p);
    writeTapReport();
    await snap(p, 'phone-sign-in', 'Phone: sign-in page');
    await out.close();
  });

  it('has nothing to tap under 44x44 on any phone screen it opened', () => {
    const tooSmall = Object.entries(tapSmall).filter(([, list]) => list.length > 0);
    expect(tooSmall).toEqual([]);
  });

  it('had no uncaught errors on the phone', () => {
    expect(pageErrors).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The inbox fills exactly the room under the top bar and any banner above the
// page (the notifications banner shows by default here). The open chat's
// header and its composer must both be fully on screen, with the banner and
// without it, on a laptop and a phone, and <main> must not scroll (if it did,
// the composer would start below the bottom of the screen). On a phone the
// banner above the inbox is one compact strip.
//
// A long chat (LONG_NAME, LONG_COUNT messages) checks that a chat opened by
// link lands on its newest message, and that it stays there when the
// message area shrinks: the window made shorter (what Android Chrome does
// for its keyboard, as layout.tsx asks it to with interactiveWidget), and
// an iPhone-style keyboard, where only window.visualViewport shrinks (faked
// here, as Chromium has no on-screen keyboard; the shell must follow it,
// use-visual-viewport-frame.ts). No real on-screen keyboard is opened.
// ---------------------------------------------------------------------------
const LONG_NAME = 'Vikram Shah';
const LONG_PHONE = '919866667777';
const LONG_COUNT = 30;
const NEWEST_LONG = `Message ${LONG_COUNT} of ${LONG_COUNT}: see you at the gym tomorrow`;

describe('the inbox fits the screen', () => {
  const app = () => inject('e2e').app;

  beforeAll(async () => {
    // Enough messages that the chat scrolls on a laptop screen, one second
    // apart (WhatsApp's timestamps are whole seconds) so they keep their order.
    const now = Math.floor(Date.now() / 1000);
    for (let i = 1; i < LONG_COUNT; i++) {
      await whatsappMessage(`Message ${i} of ${LONG_COUNT}: ${i % 3 === 0 ? 'how many grams of protein should I eat on rest days, and does it matter when?' : 'ok'}`, LONG_PHONE, LONG_NAME, now - (LONG_COUNT - i));
    }
    await whatsappMessage(NEWEST_LONG, LONG_PHONE, LONG_NAME, now);
  }, 120_000);

  /** Opens a person's chat from the inbox list; returns its link. */
  async function openChat(p: Page, who: string): Promise<string> {
    await p.goto(`${app()}/inbox`);
    await p.getByText(who).first().click({ timeout: 20_000 });
    await p.waitForURL(/[?&]c=/);
    return p.url();
  }

  /** Where the message area is scrolled to, and where the newest message sits. */
  async function chatScroll(p: Page, newest: string) {
    return p.evaluate((text) => {
      const el = document.querySelector<HTMLElement>('[data-testid="message-scroll"]');
      if (!el) return null;
      const box = el.getBoundingClientRect();
      const bubbles = Array.from(el.querySelectorAll<HTMLElement>('*')).filter((n) => n.childElementCount === 0 && (n.textContent ?? '').includes(text));
      const last = bubbles.at(-1)?.getBoundingClientRect() ?? null;
      return {
        fromBottom: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop),
        scrolls: el.scrollHeight - el.clientHeight,
        scrollTop: el.scrollTop,
        areaTop: box.top,
        areaBottom: box.bottom,
        newestTop: last?.top ?? null,
        newestBottom: last?.bottom ?? null,
      };
    }, newest);
  }

  /** The chat is at its newest message, and that message is inside the message area. */
  async function expectAtNewest(p: Page, where: string) {
    await p.getByTestId('message-scroll').getByText(NEWEST_LONG).first().waitFor({ timeout: 20_000 });
    await expect.poll(async () => (await chatScroll(p, NEWEST_LONG))?.fromBottom ?? 9999, { timeout: 5_000, message: `at the newest message (${where})` }).toBeLessThanOrEqual(2);
    // Still there a moment later (late layout, photos, fonts).
    await p.waitForTimeout(800);
    const s = (await chatScroll(p, NEWEST_LONG))!;
    report.push(`| | | | ${where}: message area ${Math.round(s.areaTop)}-${Math.round(s.areaBottom)}, newest message ${Math.round(s.newestTop ?? -1)}-${Math.round(s.newestBottom ?? -1)}, ${s.fromBottom}px from the bottom of ${s.scrolls}px |`);
    writeReport();
    expect(s.fromBottom, `at the newest message (${where})`).toBeLessThanOrEqual(2);
    expect(s.newestTop, `newest message shown (${where})`).not.toBeNull();
    expect(s.newestBottom!, `newest message inside the message area (${where})`).toBeLessThanOrEqual(s.areaBottom + 0.5);
    expect(s.newestTop!, `newest message inside the message area (${where})`).toBeGreaterThanOrEqual(s.areaTop - 0.5);
    return s;
  }

  function phoneContext() {
    return browser.newContext({ viewport: PHONE_VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
  }

  /**
   * An iPhone keyboard shrinks only the visual viewport and leaves the
   * page its full height. Chromium can't do that without an on-screen
   * keyboard, so this stands in for Safari's window.visualViewport: a test
   * sets its height and offset (setKeyboard) and its resize event fires.
   */
  async function fakeVisualViewport(ctx: BrowserContext) {
    await ctx.addInitScript(() => {
      const real = window.visualViewport;
      const fake = new EventTarget();
      let height: number | null = null;
      let top = 0;
      for (const key of ['width', 'offsetLeft', 'pageLeft', 'pageTop', 'scale'] as const) {
        Object.defineProperty(fake, key, { get: () => (real ? real[key] : key === 'scale' ? 1 : 0) });
      }
      Object.defineProperty(fake, 'height', { get: () => height ?? real?.height ?? window.innerHeight });
      Object.defineProperty(fake, 'offsetTop', { get: () => top });
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
      (window as unknown as { __e2eKeyboard: (h: number | null, t: number) => void }).__e2eKeyboard = (h, t) => {
        height = h;
        top = t;
        fake.dispatchEvent(new Event('resize'));
        fake.dispatchEvent(new Event('scroll'));
      };
    });
  }

  /** Opens (height, offset) or closes (null, 0) the faked iPhone keyboard. */
  function setKeyboard(p: Page, height: number | null, top: number) {
    return p.evaluate(([h, t]) => (window as unknown as { __e2eKeyboard: (h: number | null, t: number) => void }).__e2eKeyboard(h, t), [height, top] as const);
  }

  /** The app frame's two keyboard variables, as the shell wrote them. */
  function frameVars(p: Page) {
    return p.evaluate(() => {
      const frame = document.querySelector<HTMLElement>('[data-app-frame]')!;
      return { top: frame.style.getPropertyValue('--pushup-frame-top'), height: frame.style.getPropertyValue('--pushup-frame-height') };
    });
  }

  interface Box { top: number; bottom: number; left: number; right: number }
  async function measure(p: Page) {
    return p.evaluate(() => {
      const box = (sel: string): Box | null => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return null;
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      const main = document.querySelector('main')!;
      return {
        height: window.innerHeight,
        width: window.innerWidth,
        appBar: box('header'),
        banner: box('[data-testid="notification-banner"]'),
        inbox: box('main > [data-app-fill]'),
        header: box('[data-testid="thread-header"]'),
        composer: box('[data-testid="message-composer"]'),
        mainScrolls: main.scrollHeight - main.clientHeight,
        documentScrolls: document.documentElement.scrollHeight - window.innerHeight,
      };
    });
  }

  async function expectFits(p: Page, where: string, withBanner: boolean) {
    // The chat is open and drawn.
    await p.getByTestId('message-composer').waitFor({ timeout: 20_000 });
    await p.getByTestId('thread-header').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(300);
    const m = await measure(p);
    const at = (b: Box | null) => (b ? `${Math.round(b.top)}-${Math.round(b.bottom)}` : 'none');
    report.push(`| | | | ${where}: screen ${m.width}x${m.height}, banner ${at(m.banner)}, inbox ${at(m.inbox)}, chat header ${at(m.header)}, composer ${at(m.composer)}, <main> extra scroll ${m.mainScrolls}px |`);
    writeReport();
    if (withBanner) expect(m.banner, `banner shows (${where})`).not.toBeNull();
    else expect(m.banner, `banner hidden (${where})`).toBeNull();
    expect(m.inbox, `inbox fills <main> (${where})`).not.toBeNull();
    expect(m.header, `chat header (${where})`).not.toBeNull();
    expect(m.composer, `composer (${where})`).not.toBeNull();
    // The composer is fully inside the screen.
    expect(m.composer!.top, `composer starts on screen (${where})`).toBeGreaterThanOrEqual(0);
    expect(m.composer!.bottom, `composer ends on screen (${where})`).toBeLessThanOrEqual(m.height + 0.5);
    // The chat header is fully on screen, under the top bar.
    expect(m.header!.top, `chat header under the top bar (${where})`).toBeGreaterThanOrEqual(m.appBar!.bottom - 0.5);
    expect(m.header!.bottom, `chat header on screen (${where})`).toBeLessThanOrEqual(m.height);
    // The inbox reaches the bottom of the screen and no further.
    expect(Math.abs(m.inbox!.bottom - m.height), `inbox ends at the bottom of the screen (${where})`).toBeLessThanOrEqual(1);
    // Under the banner, not over its bottom edge.
    if (m.banner) expect(m.inbox!.top, `inbox starts below the banner (${where})`).toBeGreaterThanOrEqual(m.banner.bottom - 0.5);
    // Nothing scrolls: not <main>, not the page.
    expect(m.mainScrolls, `<main> scrolls (${where})`).toBeLessThanOrEqual(1);
    expect(m.documentScrolls, `page scrolls (${where})`).toBeLessThanOrEqual(0);
  }

  async function hideBanner(p: Page) {
    await p.getByTestId('notification-banner').getByRole('button', { name: 'Hide for now' }).click();
    await p.getByTestId('notification-banner').waitFor({ state: 'detached' });
  }

  it('on a laptop, with the banner and without it', async () => {
    // A new tab: the banner's "Hide for now" lasts for one tab, so it shows here.
    const p = await desk.newPage();
    try {
      await openChat(p, NAME);
      await p.getByTestId('notification-banner').waitFor({ timeout: 20_000 });
      await expectFits(p, 'Laptop with the banner', true);
      await snap(p, 'inbox-fit-laptop-banner', 'Laptop: chat open under "Notifications are blocked"; header and composer fully on screen');
      await hideBanner(p);
      await expectFits(p, 'Laptop without the banner', false);
      await snap(p, 'inbox-fit-laptop', 'Laptop: banner hidden; the inbox fills the screen, composer at the bottom');
    } finally {
      await p.close();
    }
  });

  it('on a phone, with the compact banner and without it, and on a window made 520px tall', async () => {
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    const p = await ctx.newPage();
    try {
      // Opens the chat itself, from the phone's own inbox list.
      await openChat(p, NAME);
      await p.getByTestId('notification-banner').waitFor({ timeout: 20_000 });
      await expectFits(p, 'Phone with the banner', true);
      // Above the inbox the banner is one strip: its title, the start of its
      // text, its button and its close (X), every one a fingertip in size.
      const strip = await p.getByTestId('notification-banner').evaluate((el) => {
        const r = el.getBoundingClientRect();
        const main = document.querySelector('main')!.getBoundingClientRect();
        const buttons = Array.from(el.querySelectorAll('button')).map((b) => {
          const br = b.getBoundingClientRect();
          return { w: Math.round(br.width), h: Math.round(br.height), cursor: getComputedStyle(b).cursor, visible: br.width > 0 };
        });
        return { height: Math.round(r.height), left: r.left - main.left, right: main.right - r.right, top: r.top - main.top, buttons };
      });
      report.push(`| | | | Phone banner strip: ${strip.height}px tall, buttons ${strip.buttons.map((b) => `${b.w}x${b.h}`).join(', ')} |`);
      writeReport();
      expect(strip.height, 'compact banner is one line').toBeLessThanOrEqual(64);
      expect(Math.abs(strip.left) + Math.abs(strip.right) + Math.abs(strip.top), 'banner runs edge to edge under the top bar').toBeLessThanOrEqual(1);
      expect(strip.buttons.filter((b) => b.visible).length, 'banner keeps its button and its close').toBeGreaterThanOrEqual(2);
      for (const b of strip.buttons.filter((x) => x.visible)) {
        expect(Math.min(b.w, b.h), 'banner buttons are a fingertip in size').toBeGreaterThanOrEqual(44);
        expect(b.cursor).toBe('pointer');
      }
      await snap(p, 'inbox-fit-phone-banner', 'Phone: chat open under the notifications banner, shown as one compact strip; header and composer fully on screen');
      // A window made shorter (what Android Chrome does for its keyboard,
      // see layout.tsx): less room, same rule. No keyboard is opened here.
      await p.setViewportSize({ width: PHONE_VIEWPORT.width, height: 520 });
      await expectFits(p, 'Phone with the banner, window 520px tall', true);
      await snap(p, 'inbox-fit-phone-banner-short', 'Phone, window made 520px tall, compact banner showing: header and composer still on screen');
      await p.setViewportSize(PHONE_VIEWPORT);
      await hideBanner(p);
      await expectFits(p, 'Phone without the banner', false);
      await snap(p, 'inbox-fit-phone', 'Phone: banner hidden; the chat fills the screen, composer at the bottom');
      await p.setViewportSize({ width: PHONE_VIEWPORT.width, height: 520 });
      await expectFits(p, 'Phone without the banner, window 520px tall', false);
      await snap(p, 'inbox-fit-phone-short', 'Phone, window made 520px tall: header and composer still on screen');
    } finally {
      await ctx.close();
    }
  });

  it('opens a chat by its link at the newest message, on a laptop and a phone', async () => {
    // The link, taken from the inbox in one tab...
    const first = await desk.newPage();
    let link = '';
    try {
      link = await openChat(first, LONG_NAME);
    } finally {
      await first.close();
    }
    // ...opened straight in a new tab, as from a notification or a message.
    const p = await desk.newPage();
    try {
      await p.goto(link);
      await p.getByTestId('message-composer').waitFor({ timeout: 20_000 });
      const s = await expectAtNewest(p, 'Laptop, chat opened by link');
      expect(s.scrolls, 'the long chat scrolls').toBeGreaterThan(200);
      await snap(p, 'inbox-link-newest-laptop', `Laptop: ${LONG_NAME}'s chat opened straight from its link lands on the newest message`);
    } finally {
      await p.close();
    }
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    const ph = await ctx.newPage();
    try {
      await ph.goto(link);
      await ph.getByTestId('message-composer').waitFor({ timeout: 20_000 });
      await expectAtNewest(ph, 'Phone, chat opened by link');
      await snap(ph, 'inbox-link-newest-phone', `Phone: ${LONG_NAME}'s chat opened straight from its link lands on the newest message`);
    } finally {
      await ctx.close();
    }
  });

  it('keeps the composer on screen and the chat at the newest message when the screen shrinks (keyboard room)', async () => {
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    await fakeVisualViewport(ctx);
    const p = await ctx.newPage();
    const composerBox = () => p.getByTestId('message-composer').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    const headerTop = () => p.locator('header').first().evaluate((el) => el.getBoundingClientRect().top);
    try {
      await openChat(p, LONG_NAME);
      await expectAtNewest(p, 'Phone 390x844, before');

      // 1. The window itself gets shorter, 844 -> 500 (Android Chrome with
      //    interactiveWidget resizes-content).
      await p.setViewportSize({ width: PHONE_VIEWPORT.width, height: 500 });
      await expectAtNewest(p, 'Phone, window 500px tall');
      let c = await composerBox();
      expect(c.top, 'composer on screen (window 500px tall)').toBeGreaterThanOrEqual(0);
      expect(c.bottom, 'composer on screen (window 500px tall)').toBeLessThanOrEqual(500.5);
      await snap(p, 'inbox-keyboard-window-short', 'Phone, window 844 -> 500px tall (as Android shrinks it for the keyboard): composer above the cut, chat still at the newest message');
      await p.setViewportSize(PHONE_VIEWPORT);
      await expectAtNewest(p, 'Phone, window back to 844px');

      // 2. iPhone-style: only the visible part shrinks (to 500px), and the
      //    browser pans it 120px down; the frame must follow it.
      await setKeyboard(p, 500, 120);
      await expect.poll(() => headerTop(), { timeout: 5_000, message: 'top bar follows the visible screen' }).toBeGreaterThanOrEqual(119.5);
      await expectAtNewest(p, 'Phone, iPhone-style keyboard (visible screen 500px, panned 120px)');
      c = await composerBox();
      expect(c.top, 'composer inside the visible screen (iPhone-style)').toBeGreaterThanOrEqual(120);
      expect(c.bottom, 'composer inside the visible screen (iPhone-style)').toBeLessThanOrEqual(620.5);
      expect(await frameVars(p)).toEqual({ top: '120px', height: '500px' });
      // Toasts start on the visible screen, not above it.
      await expect.poll(() => p.evaluate(() => document.documentElement.style.getPropertyValue('--pushup-toasts-view-top')), { timeout: 5_000 }).toBe('120px');
      await snap(p, 'inbox-keyboard-visual-viewport', 'Phone, iPhone-style keyboard (visible screen 500px, panned 120px): the app frame follows it, composer just above the keyboard, chat at the newest message');

      // Keyboard closed: the frame goes back to the whole screen.
      await setKeyboard(p, null, 0);
      await expect.poll(() => headerTop(), { timeout: 5_000 }).toBeLessThanOrEqual(0.5);
      await expectAtNewest(p, 'Phone, keyboard closed');
      c = await composerBox();
      expect(c.bottom, 'composer at the bottom again').toBeLessThanOrEqual(PHONE_VIEWPORT.height + 0.5);

      // Someone reading older messages is left where they are.
      await p.getByTestId('message-scroll').evaluate((el) => {
        el.scrollTop = 0;
      });
      await p.waitForTimeout(200);
      await p.setViewportSize({ width: PHONE_VIEWPORT.width, height: 500 });
      await p.waitForTimeout(500);
      expect((await chatScroll(p, NEWEST_LONG))!.scrollTop, 'scrolled-up reader stays put').toBeLessThanOrEqual(2);
    } finally {
      await ctx.close();
    }
  });

  /**
   * A phone, 360px wide (the narrowest common phone), whose browser reports
   * notifications as `permission` ('unsupported': an iPhone in Safari, with
   * no Notification at all). The browser's own prompt can't be clicked in a
   * test, so asking again answers "still blocked".
   */
  async function bannerPhone(permission: 'default' | 'denied' | 'unsupported', mode: 'dark' | 'light' = 'dark') {
    const ctx = await browser.newContext({
      viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: mode, timezoneId: 'Asia/Kolkata',
      ...(permission === 'unsupported' ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' } : {}),
    });
    await watch(ctx);
    await signIn(ctx, coach);
    await ctx.addInitScript(([state, theme]) => {
      try {
        localStorage.setItem('wacrm.mode', theme);
      } catch {
        // about:blank has no storage
      }
      const w = window as unknown as { Notification?: typeof Notification };
      if (state === 'unsupported') {
        delete w.Notification;
        return;
      }
      const N = w.Notification;
      if (!N) return;
      Object.defineProperty(N, 'permission', { configurable: true, get: () => state });
      (N as unknown as { requestPermission: unknown }).requestPermission = () => Promise.resolve(state === 'denied' ? 'denied' : 'default');
    }, [permission, mode] as const);
    return ctx;
  }

  /** What the compact strip shows: every visible piece of text, the title's fit, the size. */
  async function stripReading(p: Page, testId = 'notification-banner') {
    return p.getByTestId(testId).evaluate((el) => {
      const texts: string[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = (n.textContent ?? '').trim();
        const parent = n.parentElement;
        if (!text || !parent || !parent.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) continue;
        const r = parent.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        texts.push(text);
      }
      const title = el.querySelector<HTMLElement>('[data-slot="alert-title"]')!;
      const body = el.querySelector<HTMLElement>('[data-testid="notification-banner-body"]') ?? el.querySelector<HTMLElement>('[data-slot="alert-description"]')!;
      const titleShown = title.checkVisibility();
      const bodyShown = body.checkVisibility();
      const buttons = Array.from(el.querySelectorAll('button'))
        .filter((b) => b.checkVisibility())
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), fits: b.scrollWidth <= b.clientWidth, cursor: getComputedStyle(b).cursor, right: r.right };
        });
      return {
        texts,
        buttons,
        stripRight: el.getBoundingClientRect().right,
        height: Math.round(el.getBoundingClientRect().height),
        titleShown,
        titleFits: title.scrollWidth <= title.clientWidth,
        titleWidths: `${title.scrollWidth}/${title.clientWidth}`,
        bodyShown,
        bodyFits: body.scrollHeight <= body.clientHeight + 1,
        bodyHeights: `${body.scrollHeight}/${body.clientHeight}`,
        top: Math.round(el.getBoundingClientRect().top),
      };
    });
  }

  /**
   * The app's language is chosen when it is built (NEXT_PUBLIC_APP_LOCALE),
   * and this build is English. To check the other languages fit the same
   * 360px strip, their wording is put in place of the English on the page
   * (the visible title or steps, and the button), and the strip measured
   * again.
   */
  const LOCALES = ['es', 'pt', 'ko'] as const;
  const catalogue = (locale: string) => JSON.parse(readFileSync(path.resolve(__dirname, `../../messages/${locale}.json`), 'utf8')) as Record<string, Record<string, string>>;
  async function showWording(p: Page, testId: string, words: { title?: string; body?: string; button?: string }) {
    await p.getByTestId(testId).evaluate((el, w) => {
      const visibleSpan = (box: Element | null) => Array.from(box?.querySelectorAll('span') ?? []).find((s) => s.checkVisibility()) ?? null;
      if (w.title) {
        const title = el.querySelector('[data-slot="alert-title"]');
        const span = visibleSpan(title);
        if (span) span.textContent = w.title;
      }
      if (w.body) {
        const span = visibleSpan(el.querySelector('[data-testid="notification-banner-body"]'));
        if (span) span.textContent = w.body;
      }
      if (w.button) {
        // The first visible button with text (the close (X) has none).
        const button = Array.from(el.querySelectorAll('button')).find((b) => b.checkVisibility() && (b.textContent ?? '').trim());
        // Its visible label: a span of its own, or its bare text.
        const label = (button && visibleSpan(button)) ?? (button && Array.from(button.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim()));
        if (label) label.textContent = w.button;
      }
    }, words);
    await p.waitForTimeout(100);
  }

  /** The strip is whole: title (or steps) not cut, buttons not cut and inside the strip, a fingertip in size. */
  function expectStripWhole(s: Awaited<ReturnType<typeof stripReading>>, where: string, steps: boolean) {
    expect(s.height, `strip is compact (${where})`).toBeLessThanOrEqual(64);
    if (steps) expect(s.bodyFits, `steps shown whole (${where}: ${s.bodyHeights})`).toBe(true);
    else expect(s.titleFits, `title shown whole (${where}: ${s.titleWidths})`).toBe(true);
    for (const b of s.buttons) {
      expect(b.fits, `button text whole (${where})`).toBe(true);
      expect(b.right, `button inside the strip (${where})`).toBeLessThanOrEqual(s.stripRight + 0.5);
      expect(Math.min(b.w, b.h), `button a fingertip in size (${where})`).toBeGreaterThanOrEqual(44);
      expect(b.cursor, `pointer cursor (${where})`).toBe('pointer');
    }
  }

  it('shows each compact banner whole on a 360px phone: short title, button, close, no stray text (dark and light)', async () => {
    const cases = [
      { permission: 'default' as const, mode: 'dark' as const, name: 'inbox-strip-turn-on-360', note: 'Phone 360px, inbox: "Notifications off" strip, whole title, Turn on and close, no stray text', texts: ['Notifications off', 'Turn on'] },
      { permission: 'denied' as const, mode: 'dark' as const, name: 'inbox-strip-blocked-360', note: 'Phone 360px, inbox: "Notifications blocked" strip; after Try again (still blocked) the title reads "Still blocked"', texts: ['Still blocked', 'Try again'] },
      { permission: 'denied' as const, mode: 'light' as const, name: 'inbox-strip-blocked-360-light', note: 'Phone 360px, inbox, light mode: the strip after Try again, "Still blocked"', texts: ['Still blocked', 'Try again'] },
      { permission: 'unsupported' as const, mode: 'dark' as const, name: 'inbox-strip-iphone-360', note: 'iPhone Safari 360px, inbox: the strip shows the Add-to-Home-Screen steps in two lines, and the close', texts: ['For notifications, tap Share, then Add to Home Screen, and open the app from there.'] },
    ];
    for (const c of cases) {
      const ctx = await bannerPhone(c.permission, c.mode);
      const p = await ctx.newPage();
      try {
        await p.goto(`${app()}/inbox`);
        await p.getByTestId('notification-banner').waitFor({ timeout: 20_000 });
        await expect(p.getByTestId('notification-banner').getAttribute('data-mode')).resolves.toBe(c.permission === 'default' ? 'ask' : c.permission === 'denied' ? 'blocked' : 'ios');
        await expect(p.locator('html').getAttribute('data-mode')).resolves.toBe(c.mode);
        if (c.permission === 'denied') {
          // Before the tap: "Notifications blocked". Try again, still blocked:
          // the strip's title turns into "Still blocked", so the tap answers.
          await expect(stripReading(p).then((r) => r.texts)).resolves.toEqual(['Notifications blocked', 'Try again']);
          await p.getByTestId('notification-banner-action').click();
          await p.getByTestId('notification-banner-still-blocked').waitFor({ state: 'visible', timeout: 5_000 });
          await p.waitForTimeout(600);
          // A second tap answers again: the line is drawn afresh (it fades in once more).
          await p.getByTestId('notification-banner-still-blocked').evaluate((el) => el.setAttribute('data-e2e-old', ''));
          await p.getByTestId('notification-banner-action').click();
          await expect.poll(() => p.getByTestId('notification-banner-still-blocked').getAttribute('data-e2e-old'), { timeout: 5_000, message: '"Still blocked" drawn again on the second tap' }).toBeNull();
          await p.waitForTimeout(600);
        }
        const s = await stripReading(p);
        report.push(`| | | | ${c.name}: strip ${s.height}px tall at y=${s.top}, shows ${JSON.stringify(s.texts)}, title ${s.titleWidths}, body ${s.bodyShown ? s.bodyHeights : 'hidden'} |`);
        writeReport();
        expect(s.texts, `strip shows only its title and button (${c.name})`).toEqual(c.texts);
        expect(s.height, `strip is compact (${c.name})`).toBeLessThanOrEqual(64);
        if (c.permission === 'unsupported') {
          expect(s.titleShown, 'iPhone strip: the steps are the message').toBe(false);
          expect(s.bodyShown, 'iPhone strip shows the steps').toBe(true);
          expect(s.bodyFits, `iPhone steps shown whole (${s.bodyHeights})`).toBe(true);
        } else {
          expect(s.titleShown, 'strip shows its title').toBe(true);
          expect(s.titleFits, `title shown whole, not cut (${s.titleWidths})`).toBe(true);
          expect(s.bodyShown, 'no long text in the strip').toBe(false);
        }
        expectStripWhole(s, c.name, c.permission === 'unsupported');
        // Screen readers: no tooltips on the alert or its title (no text twice).
        await expect(p.getByTestId('notification-banner').getAttribute('title')).resolves.toBeNull();
        await expect(p.getByTestId('notification-banner-title').getAttribute('title')).resolves.toBeNull();
        await snap(p, c.name, c.note);
        // The same strip in every other language the app ships in.
        if (c.mode === 'dark') {
          for (const locale of LOCALES) {
            const nb = catalogue(locale).NotificationBanner;
            const words = c.permission === 'unsupported'
              ? { body: nb.iosBodyShort }
              : c.permission === 'denied'
                ? { title: nb.stillBlockedShort, button: nb.tryAgainShort }
                : { title: nb.askTitleShort, button: nb.turnOn };
            await showWording(p, 'notification-banner', words);
            const l = await stripReading(p);
            report.push(`| | | | ${c.name} in ${locale}: strip ${l.height}px, shows ${JSON.stringify(l.texts)}, title ${l.titleWidths}, body ${l.bodyShown ? l.bodyHeights : 'hidden'} |`);
            writeReport();
            expectStripWhole(l, `${c.name} in ${locale}`, c.permission === 'unsupported');
            if (c.permission === 'denied') {
              // The title before the tap, too.
              await showWording(p, 'notification-banner', { title: nb.blockedTitleShort });
              expectStripWhole(await stripReading(p), `${c.name} in ${locale}, before Try again`, false);
            }
            if (locale === 'pt' || (locale === 'es' && c.permission === 'unsupported')) {
              await snap(p, `${c.name}-${locale}`, `${c.note} (wording in ${locale === 'pt' ? 'Portuguese' : 'Spanish'}, measured on the same strip)`);
            }
          }
        }
        // On any other screen the banner is the full one again.
        if (c.permission === 'denied' && c.mode === 'dark') {
          await p.goto(`${app()}/contacts`);
          await p.getByTestId('notification-banner').waitFor({ timeout: 20_000 });
          await expect(p.getByTestId('notification-banner').innerText()).resolves.toContain('Notifications are blocked');
          await expect(p.getByTestId('notification-banner').innerText()).resolves.toContain('Allow notifications for Pushup CRM');
        }
      } finally {
        await ctx.close();
      }
    }
  });

  it('shows the account-access strip whole on a 360px phone when permissions fail to load', async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
    await watch(ctx);
    await signIn(ctx, coach);
    // The profile lookup (the one that reads the account role) fails, as in
    // issue #471; everything else answers as usual.
    await ctx.route('**/api/data**', async (route) => {
      const body = route.request().postData() ?? '';
      if (body.includes('"profiles"') && body.includes('beta_features')) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'e2e: profile refused' }) });
        return;
      }
      await route.continue().catch(() => {});
    });
    const p = await ctx.newPage();
    try {
      await p.goto(`${app()}/inbox`);
      await p.locator('main > [data-app-fill]').waitFor({ timeout: 20_000 });
      await p.getByTestId('account-access-alert').waitFor({ timeout: 20_000 });
      await p.waitForTimeout(300);
      const s = await stripReading(p, 'account-access-alert');
      report.push(`| | | | account-access strip 360px: ${s.height}px, shows ${JSON.stringify(s.texts)}, title ${s.titleWidths}, buttons ${s.buttons.map((b) => `${b.w}x${b.h}`).join(', ')} |`);
      writeReport();
      expect(s.texts, 'account strip shows only its short title and Retry').toEqual(["Permissions didn't load", 'Retry']);
      expect(s.bodyShown, 'no long text in the strip').toBe(false);
      expectStripWhole(s, 'account-access strip', false);
      await expect(p.locator('[data-testid="account-access-alert"] [data-slot="alert-title"]').getAttribute('title')).resolves.toBeNull();
      await snap(p, 'inbox-strip-account-360', 'Phone 360px, inbox, permissions failed to load: the account strip, "Permissions didn\'t load" and Retry, whole');
      for (const locale of LOCALES) {
        const aa = catalogue(locale).AccountAccess;
        for (const title of [aa.errorTitleShort, aa.unlinkedTitleShort]) {
          await showWording(p, 'account-access-alert', { title, button: aa.retry });
          const l = await stripReading(p, 'account-access-alert');
          report.push(`| | | | account-access strip in ${locale}: ${JSON.stringify(l.texts)}, title ${l.titleWidths} |`);
          writeReport();
          expectStripWhole(l, `account-access strip in ${locale} ("${title}")`, false);
          if (locale === 'pt' && title === aa.errorTitleShort) await snap(p, 'inbox-strip-account-360-pt', 'Phone 360px, inbox: the account strip with the Portuguese wording ("Permissões falharam", "Tentar novamente"), whole');
        }
      }
    } finally {
      await ctx.close();
    }
  });

  it('drops the frame when leaving the inbox with the keyboard open, and puts it back on return', async () => {
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    await fakeVisualViewport(ctx);
    const p = await ctx.newPage();
    const nav = async (name: string) => {
      await p.getByRole('button', { name: 'Open menu' }).click();
      // A menu item's name can carry its unread count ("Inbox 3").
      await p.getByRole('link', { name: new RegExp(`^${name}\\b`) }).first().click();
    };
    try {
      await openChat(p, NAME);
      await p.getByTestId('message-composer').waitFor({ timeout: 20_000 });
      await setKeyboard(p, 500, 120);
      await expect.poll(() => frameVars(p), { timeout: 5_000, message: 'inbox: frame follows the keyboard' }).toEqual({ top: '120px', height: '500px' });
      // In-app to Settings (no page load): the frame lets go at once.
      await nav('Settings');
      await p.waitForURL(/\/settings/);
      await p.locator('main > [data-app-fill]').waitFor({ state: 'detached', timeout: 20_000 });
      await expect.poll(() => frameVars(p), { timeout: 5_000, message: 'Settings: frame pinned to the whole page' }).toEqual({ top: '', height: '' });
      const headerTop = await p.locator('header').first().evaluate((el) => el.getBoundingClientRect().top);
      expect(headerTop, 'Settings: top bar at the top of the page').toBeLessThanOrEqual(0.5);
      await snap(p, 'frame-settings-keyboard', 'Phone, iPhone-style keyboard still open, moved in-app from the inbox to Settings: the frame is back to the whole page');
      // And back to the inbox: the frame follows the keyboard again.
      await nav('Inbox');
      await p.waitForURL(/\/inbox/);
      await p.locator('main > [data-app-fill]').waitFor({ timeout: 20_000 });
      await expect.poll(() => frameVars(p), { timeout: 5_000, message: 'back on the inbox: frame follows the keyboard again' }).toEqual({ top: '120px', height: '500px' });
      await expect.poll(() => p.locator('header').first().evaluate((el) => el.getBoundingClientRect().top), { timeout: 5_000 }).toBeGreaterThanOrEqual(119.5);
      await snap(p, 'frame-inbox-again-keyboard', 'Phone, iPhone-style keyboard open, back on the inbox in-app: the frame follows the visible screen again');
      await setKeyboard(p, null, 0);
    } finally {
      await ctx.close();
    }
  });

  it('shows a real toast on the visible screen while the iPhone keyboard is open', async () => {
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    await fakeVisualViewport(ctx);
    // The AI draft answers with an error, so the composer shows its own toast.
    await ctx.route('**/api/ai/draft', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Test toast: the draft could not be made' }) }));
    const p = await ctx.newPage();
    try {
      await openChat(p, NAME);
      await p.getByTestId('message-composer').waitFor({ timeout: 20_000 });
      await setKeyboard(p, 500, 120);
      await expect.poll(() => frameVars(p), { timeout: 5_000 }).toEqual({ top: '120px', height: '500px' });
      await p.getByTestId('message-composer').getByTitle('Draft a reply with AI').click();
      const toast = p.locator('[data-sonner-toast]').filter({ hasText: 'Test toast' }).first();
      await toast.waitFor({ timeout: 10_000 });
      await p.waitForTimeout(600);
      const top = await toast.evaluate((el) => el.getBoundingClientRect().top);
      const visibleTop = await p.evaluate(() => window.visualViewport!.offsetTop);
      report.push(`| | | | Toast with the keyboard open: visible screen from ${visibleTop}px, toast top ${Math.round(top)}px |`);
      writeReport();
      expect(visibleTop).toBe(120);
      expect(top, 'toast under the top bar on the visible screen').toBeGreaterThanOrEqual(visibleTop + 56);
      expect(top, 'toast on the visible screen').toBeLessThanOrEqual(visibleTop + 500 - 40);
      await snap(p, 'toast-keyboard-visible', 'Phone, iPhone-style keyboard open (visible screen from 120px): a real toast lands under the top bar, on the visible screen');
      await setKeyboard(p, null, 0);
    } finally {
      await ctx.close();
    }
  });

  it('leaves the frame alone on a laptop and on screens other than the inbox', async () => {
    // The page asks phones to shrink it for the keyboard (Android Chrome).
    const lp = await desk.newPage();
    try {
      await lp.goto(`${app()}/inbox`);
      await lp.locator('main > [data-app-fill]').waitFor({ timeout: 20_000 });
      const meta = await lp.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content ?? '');
      report.push(`| | | | viewport meta: ${meta} |`);
      expect(meta).toContain('interactive-widget=resizes-content');
      await lp.waitForTimeout(300);
      expect(await frameVars(lp), 'laptop: frame pinned to the whole window').toEqual({ top: '', height: '' });
    } finally {
      await lp.close();
    }

    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    await fakeVisualViewport(ctx);
    const p = await ctx.newPage();
    try {
      await p.goto(`${app()}/settings`);
      await p.locator('header h1').first().waitFor({ timeout: 20_000 });
      await setKeyboard(p, 500, 120);
      await p.waitForTimeout(400);
      // Settings scrolls inside <main>; Safari's own panning shows the field.
      expect(await frameVars(p), 'Settings with an iPhone-style keyboard: frame left pinned').toEqual({ top: '', height: '' });
      const headerTop = await p.locator('header').first().evaluate((el) => el.getBoundingClientRect().top);
      expect(headerTop, 'frame not moved on Settings').toBeLessThanOrEqual(0.5);
      // Toasts still land on the part of the screen the person sees.
      await expect.poll(() => p.evaluate(() => document.documentElement.style.getPropertyValue('--pushup-toasts-view-top')), { timeout: 5_000 }).toBe('120px');
      await setKeyboard(p, null, 0);
      await expect.poll(() => p.evaluate(() => document.documentElement.style.getPropertyValue('--pushup-toasts-view-top')), { timeout: 5_000 }).toBe('');
    } finally {
      await ctx.close();
    }
  });

  it('on a phone, hides the "Tap the ✨" hint while typing and uses the short placeholder', async () => {
    const ctx = await phoneContext();
    await watch(ctx);
    await signIn(ctx, coach);
    const p = await ctx.newPage();
    try {
      await openChat(p, NAME);
      const box = p.getByTestId('message-composer').locator('textarea');
      await box.waitFor({ timeout: 20_000 });
      await expect(box.getAttribute('placeholder')).resolves.toBe('Type a message…');
      const hint = p.getByTestId('composer-draft-hint');
      await expect(hint.isVisible()).resolves.toBe(true);
      await box.focus();
      await expect.poll(() => hint.isVisible(), { timeout: 5_000, message: 'hint hidden while typing' }).toBe(false);
      await expect(box.evaluate((el) => getComputedStyle(el).fontSize)).resolves.toBe('16px');
      await snap(p, 'inbox-phone-typing-no-hint', 'Phone: typing in the composer (box focused): the "Tap the ✨" hint is hidden for room; placeholder "Type a message…"');
      await box.blur();
      await expect.poll(() => hint.isVisible(), { timeout: 5_000, message: 'hint back once typing stops' }).toBe(true);
    } finally {
      await ctx.close();
    }
  });

  it('had no uncaught errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
