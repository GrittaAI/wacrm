// Role audit (test-only, branch claude/role-audit-test, never merged):
// what an owner, an admin, an agent and a viewer can open and change
// today, in a real Chromium on the production build (fresh Postgres,
// local AWS fakes, a stand-in WAHA server; nothing reaches WhatsApp).
//
//   1. UI: each role opens the menu, every Settings section, the AI
//      Agents page, Broadcasts, Contacts and Automations. A screenshot of
//      each, plus whether the WAHA form and its buttons are usable.
//   2. An agent tries the WAHA buttons it can see (Save, Restart).
//   3. Server: each role calls the app's APIs and the data API directly
//      (no UI), to see whether the server refuses, not just the screen.
//
// Findings go to e2e-screenshots/role-audit/report.md.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/role-audit.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/role-audit');
const DESKTOP = { width: 1440, height: 900 };
const WAHA_PORT = 4595;
const WAHA_URL = `http://localhost:${WAHA_PORT}`;
const ROUTING_KEY = `waha_${randomBytes(16).toString('hex')}`;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = { owner: 'Asha Owner', admin: 'Priya Admin', agent: 'Ravi Agent', viewer: 'Vik Viewer' };
const ROLES: Role[] = ['owner', 'admin', 'agent', 'viewer'];

const SECTIONS = ['overview', 'whatsapp', 'inbox', 'members', 'api', 'templates', 'quick-replies', 'fields', 'deals', 'coaching', 'profile'] as const;

const people = {} as Record<Role, Coach>;
let browser: Browser;
const sql = pgClient();
let waha: Server;
const wahaCalls: string[] = [];
const shots: string[] = [];
const ui: string[] = [];
const api: Record<string, Partial<Record<Role, string>>> = {};
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  const apiRows = Object.entries(api).map(([k, v]) => `| ${k} | ${ROLES.map((r) => v[r] ?? '').join(' | ')} |`);
  writeFileSync(
    path.join(OUT, 'report.md'),
    ['# Role audit', '', '## What each role sees (UI)', ...ui.map((l) => `- ${l}`), '',
      '## Server checks (called directly, no UI)', '| Action | owner | admin | agent | viewer |', '|---|---|---|---|---|', ...apiRows, '',
      `WAHA server calls received: ${wahaCalls.length}`, ...wahaCalls.slice(0, 30).map((c) => `- ${c}`), '',
      '## Screenshots', '| # | File | Page | What it shows |', '|---|---|---|---|', ...shots, '',
      `Uncaught page errors: ${pageErrors.length}`, ...pageErrors.slice(0, 30).map((e) => `- ${e}`)].join('\n') + '\n',
  );
}

async function snap(p: Page, role: Role, name: string, note: string) {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${role}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[role]} (${role}): ${note} |`);
  writeReport();
}

function record(action: string, role: Role, result: string) {
  (api[action] ??= {})[role] = result;
  writeReport();
}

function startFakeWaha(): Promise<Server> {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      wahaCalls.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      if (/\/api\/sessions\/[^/]+$/.test(req.url ?? '') && req.method === 'GET') {
        res.end(JSON.stringify({ name: 'default', status: 'WORKING', me: { id: '919900000000@c.us', pushName: 'Studio' } }));
      } else if (/\/auth\/qr/.test(req.url ?? '')) {
        res.end(JSON.stringify({ mimetype: 'image/png', data: '' }));
      } else res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(WAHA_PORT, () => resolve(server)));
}

async function newPage(who: Coach) {
  const ctx: BrowserContext = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(who.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  }));
  return ctx.newPage();
}

async function seedContact(name: string, phone: string, assignee: string | null) {
  const c = await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`,
    [people.owner.id, people.owner.accountId, phone, name]);
  const conv = await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
    [people.owner.id, people.owner.accountId, c.rows[0].id, assignee]);
  await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_text) VALUES ($1,'customer',$2)`, [conv.rows[0].id, `Hi, I am ${name}`]);
  return c.rows[0].id as string;
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    // What redeeming an invite does (redeem_invitation): join the owner's account with this role.
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [people.owner.accountId, r, people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  // WhatsApp linked through (stand-in) WAHA, as after the owner's setup.
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, verify_token, status, connected_at,
                                  waha_base_url, waha_session, waha_webhook_secret, waha_phone)
     VALUES ($1, $2, 'waha', $3, $4, 'plain-verify-token', 'connected', now(), $5, 'default', $6, '919900000000')`,
    [people.owner.id, people.owner.accountId, ROUTING_KEY, encrypt('e2e-waha-api-key'), WAHA_URL, encrypt('e2e-hmac-secret')],
  );
  await sql.query(`INSERT INTO ai_configs (account_id, created_by, provider, model, api_key, system_prompt) VALUES ($1,$2,'openai','gpt-4o-mini',$3,'You are the studio assistant.')`,
    [people.owner.accountId, people.owner.id, encrypt('sk-test-not-real')]);
  await sql.query(`INSERT INTO quick_replies (user_id, account_id, title, content_text) VALUES ($1,$2,'Prices','Our 12 week plan is Rs 9,999.')`, [people.owner.id, people.owner.accountId]);
  await seedContact('Meera Joshi', '919811200001', people.agent.id);
  await seedContact('Karan Malhotra', '919811200002', null);
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => waha?.close(r));
  await sql.end();
});

describe('1. what each role sees', () => {
  for (const role of ROLES) {
    it(`${role}: menu, every Settings section and the main pages`, async () => {
      const p = await newPage(people[role]);
      await p.goto(`${app()}/dashboard`);
      await snap(p, role, 'menu', 'main menu and dashboard');
      const nav = await p.locator('nav, aside').first().innerText().catch(() => '');
      ui.push(`${role}: menu shows ${nav.split('\n').map((s) => s.trim()).filter(Boolean).join(' / ')}`);

      for (const s of SECTIONS) {
        await p.goto(`${app()}/settings?tab=${s}`);
        await snap(p, role, `settings-${s}`, `Settings > ${s}`);
      }
      const rail = await p.locator('main').innerText().catch(() => '');
      ui.push(`${role}: Settings sections listed: ${SECTIONS.filter((s) => rail.toLowerCase().includes(s.replace('-', ' ')) || (s === 'api' && /api keys/i.test(rail))).join(', ')}`);

      // The WhatsApp (WAHA) screen in detail.
      await p.goto(`${app()}/settings?tab=whatsapp`);
      await p.waitForLoadState('networkidle').catch(() => {});
      await p.waitForTimeout(800);
      const url = p.locator('#waha-base-url');
      const urlVisible = await url.isVisible().catch(() => false);
      const urlValue = urlVisible ? await url.inputValue() : '';
      const urlEditable = urlVisible ? await url.isEditable() : false;
      const btn = async (name: RegExp) => {
        const b = p.getByRole('button', { name }).first();
        if (!(await b.isVisible().catch(() => false))) return 'hidden';
        return (await b.isEnabled()) ? 'clickable' : 'greyed out';
      };
      ui.push(`${role}: WhatsApp screen shows WAHA server address ${urlVisible ? `"${urlValue}" (${urlEditable ? 'editable' : 'read-only'})` : 'not shown'}; Save ${await btn(/^save/i)}; Restart ${await btn(/restart/i)}; Log out ${await btn(/log ?out/i)}; Import chats ${await btn(/import/i)}`);

      await p.goto(`${app()}/agents`);
      await snap(p, role, 'ai-agents', 'AI Agents setup page');
      await p.goto(`${app()}/broadcasts`);
      await snap(p, role, 'broadcasts', 'Broadcasts');
      ui.push(`${role}: Broadcasts "New broadcast" ${await btn(/new broadcast|create broadcast/i)}`);
      await p.goto(`${app()}/automations`);
      await snap(p, role, 'automations', 'Automations');
      await p.goto(`${app()}/contacts`);
      await snap(p, role, 'contacts', 'Contacts (both test customers exist; one chat is assigned to Ravi, one to nobody)');
      const contactsText = await p.locator('main').innerText().catch(() => '');
      ui.push(`${role}: Contacts lists ${['Meera Joshi', 'Karan Malhotra'].filter((n) => contactsText.includes(n)).join(', ') || 'none'}`);
      await p.goto(`${app()}/inbox`);
      await snap(p, role, 'inbox', 'Inbox');
      await p.context().close();
    });
  }
});

describe('2. an agent presses the WAHA buttons it can see', () => {
  it('agent: Restart and Save on the WhatsApp screen', async () => {
    const p = await newPage(people.agent);
    await p.goto(`${app()}/settings?tab=whatsapp`);
    await p.waitForLoadState('networkidle').catch(() => {});
    const before = wahaCalls.length;
    const restart = p.getByRole('button', { name: /restart/i }).first();
    if (await restart.isVisible().catch(() => false)) {
      const resp = p.waitForResponse((r) => r.url().includes('/api/whatsapp/waha') && r.request().method() === 'PATCH', { timeout: 10_000 }).catch(() => null);
      await restart.click();
      const r = await resp;
      await p.waitForTimeout(800);
      await snap(p, 'agent', 'presses-restart', `after pressing Restart (server answered ${r?.status() ?? 'nothing'})`);
      ui.push(`agent: pressing Restart -> server ${r?.status() ?? 'no request'}; WAHA server reached: ${wahaCalls.slice(before).some((c) => /restart/.test(c)) ? 'yes' : 'no'}`);
    } else ui.push('agent: Restart button not shown');
    await p.context().close();
  });
});

describe('3. server checks, called directly as each role', () => {
  const status = async (res: Response) => {
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(text); } catch { /* */ }
    return { code: res.status, body };
  };

  for (const role of ROLES) {
    it(`${role}: APIs and data`, async () => {
      const who = people[role];
      const json = (m: string, b?: unknown) => ({ method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });

      let r = await status(await who.fetch('/api/whatsapp/waha'));
      record('Read WAHA settings (GET /api/whatsapp/waha)', role, `${r.code}${r.body.base_url ? `: sees server ${String(r.body.base_url)}, session` : ''}`);
      r = await status(await who.fetch('/api/whatsapp/config'));
      record('Read WhatsApp connection (GET /api/whatsapp/config)', role, `${r.code}: ${Object.keys(r.body).slice(0, 6).join(', ')}`);

      // Secrets straight from the data API (what a curious teammate could fetch with dev tools).
      const wc = await who.db.from('whatsapp_config').select('access_token, waha_webhook_secret, verify_token, waha_base_url').maybeSingle();
      const row = (wc.data ?? {}) as Record<string, unknown>;
      record('Data API: read stored WhatsApp secrets', role, wc.error ? `refused (${wc.error.code})` : Object.keys(row).filter((k) => row[k]).map((k) => (k === 'verify_token' ? 'verify_token (plain text)' : k === 'waha_base_url' ? 'server address' : `${k} (encrypted)`)).join(', ') || 'nothing');
      const ai = await who.db.from('ai_configs').select('api_key, system_prompt').maybeSingle();
      record('Data API: read AI provider key', role, ai.error ? `refused (${ai.error.code})` : (ai.data as { api_key?: string } | null)?.api_key ? 'gets api_key (encrypted)' : 'nothing');

      r = await status(await who.fetch('/api/ai/config'));
      record('Read AI setup (GET /api/ai/config)', role, String(r.code));
      r = await status(await who.fetch('/api/account/members'));
      record('List team members (GET /api/account/members)', role, String(r.code));
      r = await status(await who.fetch('/api/account/invitations'));
      record('List invite links (GET /api/account/invitations)', role, String(r.code));
      r = await status(await who.fetch('/api/account/api-keys'));
      record('List API keys (GET /api/account/api-keys)', role, String(r.code));

      // Writes. Each role works on throwaway rows of its own.
      const del = await who.db.from('contacts').insert({ account_id: who.accountId, user_id: who.id, phone: `9198000${ROLES.indexOf(role)}0001`, name: `Temp ${role}` }).select('id').maybeSingle();
      record('Create a contact', role, del.error ? `refused (${del.error.code})` : 'allowed');
      // Delete a contact someone else created (the owner's seeded customer copy).
      const victim = await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,'Victim') RETURNING id`, [people.owner.id, people.owner.accountId, `9197000${ROLES.indexOf(role)}0001`]);
      const d = await who.db.from('contacts').delete().eq('id', victim.rows[0].id).select('id');
      record("Delete a contact someone else owns", role, d.error ? `refused (${d.error.code})` : (d.data as unknown[] | null)?.length ? 'DELETED' : 'refused (no rows)');
      const bc = await who.db.from('broadcasts').insert({ account_id: who.accountId, user_id: who.id, name: `audit ${role}`, template_name: 'hello' }).select('id').maybeSingle();
      record('Create a broadcast (message to many contacts)', role, bc.error ? `refused (${bc.error.code})` : 'allowed');
      const acc = await who.db.from('accounts').update({ auto_assign: { enabled: false } }).eq('id', who.accountId).select('id');
      record('Change auto-assign rules (data API)', role, acc.error ? `refused (${acc.error.code})` : (acc.data as unknown[] | null)?.length ? 'CHANGED' : 'refused (no rows)');

      r = await status(await who.fetch('/api/account/invitations', json('POST', { role: 'admin', expiresInDays: 1 })));
      record('Create an invite link for a new admin', role, String(r.code));
      r = await status(await who.fetch('/api/whatsapp/waha', json('PATCH', { action: 'restart' })));
      record('Restart the WhatsApp (WAHA) session', role, String(r.code));
      r = await status(await who.fetch('/api/whatsapp/waha', json('POST', { base_url: WAHA_URL, session: 'default' })));
      record('Change WAHA server settings (POST /api/whatsapp/waha)', role, `${r.code}${r.body.error ? `: ${String(r.body.error).slice(0, 60)}` : ''}`);
      if (role === 'agent' || role === 'viewer') {
        r = await status(await who.fetch('/api/whatsapp/config', json('DELETE')));
        record('Disconnect WhatsApp (DELETE /api/whatsapp/config)', role, String(r.code));
      } else record('Disconnect WhatsApp (DELETE /api/whatsapp/config)', role, 'allowed by code (not run, would disconnect)');
    });
  }
});
