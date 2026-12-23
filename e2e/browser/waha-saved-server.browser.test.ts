// Linking WhatsApp on the chat site when its hosting settings name no
// WAHA server: the site reuses the server and key saved in the database
// by the old Settings screen. Real Chromium on the production build,
// fresh Postgres, a stand-in WAHA server; nothing reaches WhatsApp.
//
// 1. A first coach already linked a phone the old way (server and key
//    saved on their row, session "default").
// 2. A second coach opens WhatsApp: the QR shows, linked through the
//    saved server with the saved key, in a session of its own, and the
//    first coach's link is untouched.
// 3. The server is then made to behave like WAHA Core (one number
//    only): a third coach sees a plain message instead of breaking the
//    first coach's link.
//
// Runs only on a WAHA build started without deploy settings:
//   NEXT_PUBLIC_WAHA_ENABLED=true npm run build
//   E2E_NO_DEPLOY_WAHA=1 NEXT_PUBLIC_WAHA_ENABLED=true \
//     npx vitest run -c vitest.browser.config.ts e2e/browser/waha-saved-server.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { createCoach, pgClient, type Coach } from '../session';

const RUN = process.env.NEXT_PUBLIC_WAHA_ENABLED === 'true' && process.env.E2E_NO_DEPLOY_WAHA === '1';
const OUT = path.resolve(__dirname, '../../e2e-screenshots/waha-saved-server');
const DESKTOP = { width: 1440, height: 900 };
const WAHA_PORT = 4596;
const SAVED_KEY = 'e2e-saved-waha-key';
const CORE_REFUSAL =
  "WAHA Core support only 'default' session. If you want to run more then one WhatsApp account - please get WAHA PLUS version.";
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const sql = pgClient();
let browser: Browser;
let waha: Server;
let mode: 'plus' | 'core' = 'plus';
const sessions = new Map<string, string>([['default', 'WORKING']]);
const calls: string[] = [];
const wrongKey: string[] = [];
const shots: string[] = [];
const checks: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;
const people = {} as Record<'first' | 'second' | 'third', Coach>;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# WhatsApp link from the saved server: browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      `Calls to the stand-in WhatsApp server: ${calls.length}`,
      ...calls.slice(0, 30).map((c) => `- ${c}`),
      '',
      '## Screenshots',
      '| # | File | What it shows |',
      '|---|---|---|',
      ...shots,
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
  await p.waitForTimeout(600);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${note} |`);
  writeReport();
}

function startFakeWaha(): Promise<Server> {
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = req.url ?? '';
      calls.push(`${req.method} ${url}`);
      if (req.headers['x-api-key'] !== SAVED_KEY) wrongKey.push(`${req.method} ${url}`);
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const info = (name: string) => ({ name, status: sessions.get(name), me: null, config: { webhooks: [] } });
      const named = url.match(/^\/api\/sessions\/([^/?]+)/)?.[1];
      if (req.method === 'POST' && url === '/api/sessions') {
        const name = (JSON.parse(body || '{}') as { name?: string }).name ?? '';
        if (mode === 'core' && name !== 'default') return json(422, { message: CORE_REFUSAL });
        sessions.set(name, 'SCAN_QR_CODE');
        return json(201, info(name));
      }
      if (req.method === 'GET' && /^\/api\/sessions\/[^/?]+$/.test(url) && named) {
        return sessions.has(named) ? json(200, info(named)) : json(404, { message: 'not found' });
      }
      if (req.method === 'PUT' && named) return json(200, info(named));
      if (/\/auth\/qr/.test(url)) return json(200, { mimetype: 'image/png', data: PNG });
      json(200, {});
    });
  });
  return new Promise((resolve) => s.listen(WAHA_PORT, () => resolve(s)));
}

async function newPage(who: Coach): Promise<Page> {
  const ctx: BrowserContext = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

async function firstRow() {
  const r = await sql.query(`SELECT waha_session, waha_base_url, status FROM whatsapp_config WHERE account_id = $1`, [
    people.first.accountId,
  ]);
  return r.rows[0];
}

beforeAll(async () => {
  if (!RUN) return;
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  people.first = await createCoach('Asha First');
  people.second = await createCoach('Bina Second');
  people.third = await createCoach('Chetan Third');
  // What the old Settings screen left behind for the first coach.
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, status, connected_at,
                                  waha_base_url, waha_session, waha_webhook_secret, waha_phone)
     VALUES ($1,$2,'waha','waha_e2e_first',$3,'connected',now(),'http://localhost:${WAHA_PORT}','default',$4,'919900000001')`,
    [people.first.id, people.first.accountId, encrypt(SAVED_KEY), encrypt('e2e-hmac-first')],
  );
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  if (!RUN) return;
  writeReport();
  await browser?.close();
  await new Promise((r) => waha?.close(r));
  await sql.end();
});

describe.skipIf(!RUN)('chat site with no WAHA server in its hosting settings', () => {
  it('a new coach links through the saved server, in a session of its own', async () => {
    const p = await newPage(people.second);
    await p.goto(`${app()}/settings?tab=whatsapp`);
    await p.getByAltText('Scan with WhatsApp').waitFor({ state: 'visible', timeout: 30_000 });
    await snap(p, 'second-coach-qr', 'Second coach opens WhatsApp: the QR shows, using the server saved in the database');

    const created = calls.find((c) => c === 'POST /api/sessions');
    expect(created).toBeTruthy();
    const own = [...sessions.keys()].find((n) => n.startsWith('acct_'));
    expect(own).toBeTruthy();
    check(`Second coach: QR shown; a new session (${own}) was made on the saved server`);
    expect(wrongKey).toEqual([]);
    check('Every call to the WhatsApp server used the saved key');
    expect(calls.some((c) => / \/api\/sessions\/default/.test(c) && !c.startsWith('GET'))).toBe(false);
    expect(await firstRow()).toMatchObject({ waha_session: 'default', status: 'connected' });
    check("First coach's link is untouched: still session \"default\", still connected");

    const res = await people.second.fetch('/api/whatsapp/waha');
    const text = await res.text();
    expect(text).not.toContain(SAVED_KEY);
    check('The WhatsApp screen\'s data never includes the key');
    await p.context().close();
  });

  it("a server that links only one number shows a plain message and leaves the first coach's link alone", async () => {
    mode = 'core';
    const before = calls.length;
    const p = await newPage(people.third);
    await p.goto(`${app()}/settings?tab=whatsapp`);
    await p.getByText(/can link only one number/).first().waitFor({ timeout: 30_000 });
    await snap(p, 'third-coach-server-full', 'Third coach on a one-number server: a plain message instead of a broken link');
    check('Third coach: sees "can link only one number" and how to fix it');
    const later = calls.slice(before);
    expect(later.some((c) => /\/api\/sessions\/default/.test(c) && !c.startsWith('GET'))).toBe(false);
    expect(await firstRow()).toMatchObject({ waha_session: 'default', status: 'connected' });
    const third = await sql.query(`SELECT 1 FROM whatsapp_config WHERE account_id = $1`, [people.third.accountId]);
    expect(third.rowCount).toBe(0);
    check("First coach's link still untouched; nothing saved for the third coach");
    await p.context().close();
  });
});
