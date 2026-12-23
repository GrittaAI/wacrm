// Role permissions, end to end in a real Chromium on the production
// build (fresh Postgres, local AWS fakes, a stand-in WhatsApp (WAHA)
// server; nothing reaches WhatsApp).
//
// One account with an owner, an admin, an agent and a viewer. For each
// role it checks what the menu, Settings, WhatsApp, AI, team, contacts
// and activity log screens show, then calls the server directly to make
// sure the server refuses what the screen hides. Every step saves a
// screenshot to e2e-screenshots/role-permissions/ with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/role-permissions.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/role-permissions');
const DESKTOP = { width: 1440, height: 900 };
// Must match WAHA_BASE_URL in e2e/global-setup.ts.
const WAHA_PORT = 4596;
// The client site (chat.grittaai.com) builds with the WAHA screens on.
const WAHA_UI = process.env.NEXT_PUBLIC_WAHA_ENABLED === 'true';
// 1x1 transparent PNG.
// A made-up QR-style picture (not scannable) so the screenshot shows a code.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAQgAAAEICAAAAACGnTUjAAACPklEQVR42u3cOY7DMAwAQP//0xsg/cK8JAX2sDR8UFMRJJPrT3zjQgACBAgQIECAAAECBAgQIECAAAECBAgQIECAAAECBAgQIEC8FuIqRvb5/+6fzgcECBAgQIAAsR8iXJgEIe4Ofne9mg8IECBAgAAB4hxE9GDdBO8KqvF8QIAAAQIECBA/C9FtyIAAAQIECBAg3geRbaQ8tqACAQIECBAgQLQHPNFC6/GTLhAgQIAAAeJFENMLntGCaFc+IECAAAECBIh5iOmoHnR5XiBAgAABAgSIcYjsAml1caQKUl1cBQECBAgQIECsh4gmHk0gO8ipLqimG0QgQIAAAQIEiGUQUwfqFkSrGjYgQIAAAQIEiPNzje5zWfApGBAgQIAAAQLEPojo9ewgJ9uYyQ6EQIAAAQIECBD7ILqFTzbR6g9Yuo0bECBAgAABAsQ6iGgDZrqAyg6SqiAgQIAAAQIEiHmIbiEUTTC7MJIdBIEAAQIECBAgzkFUByndQqmaDwgQIECAAAHiPEQ3ugsc1UJs+YAHBAgQIECAAHH8D8Kr36sOpECAAAECBAgQ+yGqH84ueHQLsW0dKhAgQIAAAQLEtftg00AgQIAAAQIEiOdDVN9bbQgtG/CAAAECBAgQII5BdA90d195EQUECBAgQIAAsRyiChdtsGQXRKJwIECAAAECBIhzEN0GyfTiavZ7IECAAAECBIj9EG8JECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAsRj4wPazc2Faw0igQAAAABJRU5ErkJggg==';

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
const ROLES: Role[] = ['owner', 'admin', 'agent', 'viewer'];
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  admin: 'Priya Admin',
  agent: 'Ravi Agent',
  viewer: 'Vik Viewer',
};
const MARKETING = ['Broadcasts', 'Automations', 'Flows', 'AI Agents'];

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let waha: Server;
let wahaStatus: 'NONE' | 'SCAN_QR_CODE' | 'WORKING' = 'NONE';
const wahaCalls: string[] = [];
const shots: string[] = [];
const checks: string[] = [];
const server: Record<string, Partial<Record<Role, string>>> = {};
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  const rows = Object.entries(server).map(
    ([k, v]) => `| ${k} | ${ROLES.map((r) => v[r] ?? '').join(' | ')} |`,
  );
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Role permissions: browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Server answers (called directly, no screen)',
      '| Action | owner | admin | agent | viewer |',
      '|---|---|---|---|---|',
      ...rows,
      '',
      `Calls to the stand-in WhatsApp server: ${wahaCalls.length}`,
      ...wahaCalls.slice(0, 20).map((c) => `- ${c}`),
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

async function snap(p: Page, role: Role, name: string, note: string) {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${role}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[role]} (${role}): ${note} |`);
  writeReport();
}

function startFakeWaha(): Promise<Server> {
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = req.url ?? '';
      wahaCalls.push(`${req.method} ${url}`);
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const session = () => ({
        name: 'acct',
        status: wahaStatus,
        me: wahaStatus === 'WORKING' ? { id: '919900000000@c.us', pushName: 'Studio' } : null,
        config: { webhooks: [] },
      });
      if (req.method === 'GET' && /^\/api\/sessions\/[^/]+$/.test(url)) {
        if (wahaStatus === 'NONE') return json(404, { message: 'not found' });
        return json(200, session());
      }
      if (req.method === 'POST' && url === '/api/sessions') {
        wahaStatus = 'SCAN_QR_CODE';
        return json(201, session());
      }
      if (req.method === 'PUT' && /^\/api\/sessions\/[^/]+$/.test(url)) return json(200, session());
      if (/\/auth\/qr/.test(url)) return json(200, { mimetype: 'image/png', data: PNG });
      if (/\/(restart|start)$/.test(url)) return json(200, session());
      if (/\/logout$/.test(url)) {
        wahaStatus = 'SCAN_QR_CODE';
        return json(200, {});
      }
      json(200, {});
    });
  });
  return new Promise((resolve) => s.listen(WAHA_PORT, () => resolve(s)));
}

async function newPage(who: Coach): Promise<Page> {
  const ctx: BrowserContext = await browser.newContext({
    viewport: DESKTOP,
    colorScheme: 'dark',
    timezoneId: 'Asia/Kolkata',
    acceptDownloads: true,
  });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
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

const sidebar = (p: Page) => p.locator('aside[aria-label="Primary"]');
// The rail shows shimmer rows (aria-busy) until the role has loaded.
const rail = (p: Page) => p.locator('nav[aria-label="Settings sections"][aria-busy="false"]');

async function menuItems(p: Page): Promise<string> {
  // The menu shows the screens every role has until the role loads.
  await sidebar(p).locator('nav[aria-busy="false"]').waitFor({ timeout: 15_000 });
  return sidebar(p).innerText();
}

async function seedContact(name: string, phone: string, assignee: string | null) {
  const c = await sql.query(
    `INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`,
    [people.owner.id, people.owner.accountId, phone, name],
  );
  const conv = await sql.query(
    `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at)
     VALUES ($1,$2,$3,$4, now()) RETURNING id`,
    [people.owner.id, people.owner.accountId, c.rows[0].id, assignee],
  );
  await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_text) VALUES ($1,'customer',$2)`, [
    conv.rows[0].id,
    `Hi, I am ${name}`,
  ]);
  return c.rows[0].id as string;
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    // What redeeming an invite does: join the owner's account with this role.
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [
      people.owner.accountId,
      r,
      people[r].id,
    ]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  await sql.query(
    `INSERT INTO ai_configs (account_id, created_by, provider, model, api_key, system_prompt)
     VALUES ($1,$2,'openai','gpt-4o-mini',$3,'You are the studio assistant.')`,
    [people.owner.accountId, people.owner.id, encrypt('sk-test-not-real')],
  );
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

describe('owner', () => {
  it('sees every area, links the phone, and has API keys', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard`);
    const menu = await menuItems(p);
    await snap(p, 'owner', 'menu', 'full menu, including Broadcasts, Automations, Flows and AI Agents');
    for (const item of MARKETING) expect(menu).toContain(item);
    check('Owner: menu shows Broadcasts, Automations, Flows and AI Agents');

    await p.goto(`${app()}/settings`);
    await rail(p).waitFor();
    const sections = await rail(p).innerText();
    expect(sections).toContain('API keys');
    expect(sections).toContain('Activity log');
    await snap(p, 'owner', 'settings', 'Settings lists every section, API keys and Activity log included');
    check('Owner: Settings lists every section, including API keys and Activity log');

    if (WAHA_UI) {
      // Nothing is linked yet, so opening the screen starts linking by
      // itself and shows the QR code: no provider pick, no Link button.
      await p.goto(`${app()}/settings?tab=whatsapp`);
      await p.getByAltText('Scan with WhatsApp').waitFor({ state: 'visible', timeout: 30_000 });
      expect(await p.getByText(/unofficial/i).count()).toBe(0);
      expect(await p.locator('#waha-base-url').count()).toBe(0);
      expect(wahaCalls).toContain('POST /api/sessions');
      await snap(p, 'owner', 'whatsapp-qr', 'opening WhatsApp shows the QR code straight away; no unofficial warning');
      check('Owner: opening WhatsApp shows the QR code at once, with no unofficial warning and no server fields');
    } else {
      // Build without the WAHA screens: link the phone the way the
      // owner's Link phone would leave it.
      await sql.query(
        `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, status, connected_at,
                                      waha_base_url, waha_session, waha_webhook_secret, waha_phone)
         VALUES ($1,$2,'waha','waha_e2e_route',$3,'connected',now(),'http://localhost:${WAHA_PORT}','default',$4,'919900000000')`,
        [people.owner.id, people.owner.accountId, encrypt('e2e-site-waha-key'), encrypt('e2e-hmac-secret')],
      );
    }

    wahaStatus = 'WORKING';
    await p.goto(`${app()}/settings?tab=whatsapp`);
    await p.getByText('Linked to +919900000000').waitFor({ timeout: 15_000 });
    await expect(p.getByRole('button', { name: 'Log out phone' }).isVisible()).resolves.toBe(true);
    await snap(p, 'owner', 'whatsapp-linked', 'phone linked; owner sees Restart and Log out');
    check('Owner: after the phone is linked, Restart and Log out are shown');
    await p.context().close();
  });
});

describe('admin', () => {
  it('manages the team and marketing but not WhatsApp, AI keys or API keys', async () => {
    const p = await newPage(people.admin);
    await p.goto(`${app()}/dashboard`);
    const menu = await menuItems(p);
    for (const item of MARKETING) expect(menu).toContain(item);
    await snap(p, 'admin', 'menu', 'admin menu includes marketing areas');

    await p.goto(`${app()}/settings`);
    await rail(p).waitFor();
    const sections = await rail(p).innerText();
    expect(sections).not.toContain('API keys');
    expect(sections).toContain('Activity log');
    await snap(p, 'admin', 'settings', 'Settings without API keys');
    check('Admin: Settings has Activity log but no API keys');

    await p.goto(`${app()}/settings?tab=api`);
    await settle(p);
    expect(await p.getByRole('heading', { name: 'API keys' }).count()).toBe(0);
    check('Admin: opening the API keys address shows the overview instead');

    await p.goto(`${app()}/settings?tab=whatsapp`);
    await p.getByText('Linked to +919900000000').waitFor({ timeout: 15_000 });
    expect(await p.getByRole('button', { name: 'Log out phone' }).count()).toBe(0);
    expect(await p.getByRole('button', { name: 'Restart session' }).count()).toBe(0);
    expect(await p.getByRole('button', { name: 'Link phone' }).count()).toBe(0);
    expect(await p.locator('#waha-base-url').count()).toBe(0);
    await snap(p, 'admin', 'whatsapp', 'WhatsApp: status only, with a note that only the owner can link or unlink');
    check('Admin: WhatsApp screen shows only whether the phone is linked; no Link, Restart or Log out');

    await p.goto(`${app()}/agents`);
    await settle(p);
    // AI is set up, so the page opens on the Playground tab.
    await p.getByRole('tab', { name: 'Setup' }).click();
    await p.getByText('Only the account owner can change the AI provider and its keys').waitFor({ timeout: 15_000 });
    expect(await p.locator('#ai-key').count()).toBe(0);
    await expect(p.locator('#ai-model').isDisabled()).resolves.toBe(false);
    check('Admin: no AI key fields, a note that only the owner changes them; the model stays editable');
    await snap(p, 'admin', 'ai-agents', 'AI Agents: admins see the provider in use, no key fields');

    await p.goto(`${app()}/settings?tab=members`);
    await p.getByRole('button', { name: 'Invite member' }).click();
    await p.getByRole('dialog').getByRole('combobox').first().click();
    await p.waitForTimeout(400);
    const options = await p.getByRole('option').allInnerTexts();
    await snap(p, 'admin', 'invite-roles', 'invite dialog: admins can invite agents and viewers only');
    expect(options.join(' ')).not.toMatch(/\bAdmin\b/);
    expect(options.join(' ')).toMatch(/Agent/);
    check(`Admin: invite offers ${options.join(', ')} (no Admin)`);
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');

    await p.goto(`${app()}/settings?tab=activity`);
    await p.getByRole('heading', { name: 'Activity log' }).waitFor();
    expect(await p.getByRole('button', { name: 'Download CSV' }).count()).toBe(0);
    await snap(p, 'admin', 'activity', 'activity log without the Download button');
    check('Admin: can read the activity log, cannot download it');

    await p.goto(`${app()}/contacts`);
    await p.getByText('Karan Malhotra').waitFor();
    await p.getByRole('row', { name: /Karan Malhotra/ }).locator('button[aria-haspopup="menu"]').click();
    // The menu opens with a short animation, so wait for the item.
    await p.getByRole('menuitem', { name: 'Delete' }).waitFor({ timeout: 5_000 });
    await snap(p, 'admin', 'contacts', 'contacts: admins see Delete');
    check('Admin: sees every contact and can delete');
    await p.context().close();
  });
});

describe('agent', () => {
  it('sees only the inbox side of the app and their own customers', async () => {
    const p = await newPage(people.agent);
    await p.goto(`${app()}/dashboard`);
    const menu = await menuItems(p);
    for (const item of MARKETING) expect(menu).not.toContain(item);
    await p.getByRole('button', { name: 'New', exact: true }).click();
    await p.getByRole('menuitem', { name: 'New contact' }).waitFor({ timeout: 5_000 });
    expect(await p.getByRole('menuitem', { name: 'New broadcast' }).count()).toBe(0);
    expect(await p.getByRole('menuitem', { name: 'New automation' }).count()).toBe(0);
    await snap(p, 'agent', 'menu', 'no Broadcasts, Automations, Flows or AI Agents; New offers only a contact or deal');
    await p.keyboard.press('Escape');
    check('Agent: menu has no Broadcasts, Automations, Flows or AI Agents');
    check('Agent: the dashboard New button offers only a contact or a deal');

    await p.goto(`${app()}/broadcasts`);
    await p.waitForURL(/\/inbox/, { timeout: 15_000 });
    await snap(p, 'agent', 'broadcasts-redirect', 'typing the Broadcasts address lands on the inbox');
    check('Agent: opening /broadcasts directly goes to the inbox');

    await p.goto(`${app()}/settings`);
    await rail(p).waitFor();
    // Each rail button shows its name, then a short value (for example the theme) under it.
    const sections = (await rail(p).getByRole('button').allInnerTexts())
      .map((s) => s.trim().split('\n')[0].trim())
      .filter(Boolean);
    expect(sections.sort()).toEqual(['Appearance', 'Login & security', 'Your profile'].sort());
    await snap(p, 'agent', 'settings', 'Settings: only their own profile, login and appearance');
    check(`Agent: Settings lists only ${sections.join(', ')}`);

    await p.goto(`${app()}/settings?tab=whatsapp`);
    await settle(p);
    expect(await p.getByText('Linked to +919900000000').count()).toBe(0);
    check('Agent: the WhatsApp settings address shows their profile instead');

    await p.goto(`${app()}/contacts`);
    await p.getByText('Meera Joshi').waitFor();
    expect(await p.getByText('Karan Malhotra').count()).toBe(0);
    await p.getByRole('row', { name: /Meera Joshi/ }).locator('button[aria-haspopup="menu"]').click();
    expect(await p.getByRole('menuitem', { name: 'Delete' }).count()).toBe(0);
    await snap(p, 'agent', 'contacts', 'contacts: only the customer assigned to them, no Delete');
    check('Agent: sees only their assigned customer, and no Delete');
    await p.context().close();

  });
});

describe('viewer', () => {
  it('reads but has no controls to change anything', async () => {
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/dashboard`);
    const menu = await menuItems(p);
    for (const item of MARKETING) expect(menu).not.toContain(item);
    expect(await p.getByRole('button', { name: 'New', exact: true }).count()).toBe(0);
    await snap(p, 'viewer', 'menu', 'viewer menu: no marketing areas and no New button');
    check('Viewer: menu has no Broadcasts, Automations, Flows or AI Agents');
    check('Viewer: the dashboard has no New button');

    await p.goto(`${app()}/contacts`);
    await p.getByText('Meera Joshi').waitFor();
    expect(await p.getByRole('button', { name: 'Add Contact' }).count()).toBe(0);
    expect(await p.getByRole('button', { name: 'Import' }).count()).toBe(0);
    expect(await p.getByRole('row', { name: /Meera Joshi/ }).locator('button[aria-haspopup="menu"]').count()).toBe(0);
    expect(await p.getByRole('row', { name: /Meera Joshi/ }).getByRole('checkbox').count()).toBe(0);
    await snap(p, 'viewer', 'contacts', 'contacts: no Add, Import, Edit or Delete');
    check('Viewer: contacts show no Add, Import, Edit or Delete');

    await p.goto(`${app()}/settings?tab=activity`);
    await settle(p);
    expect(await p.getByRole('heading', { name: 'Activity log' }).count()).toBe(0);
    await snap(p, 'viewer', 'settings', 'the activity log address shows their profile');
    check('Viewer: cannot open the activity log');
    await p.context().close();
  });
});

describe('server refuses what the screen hides', () => {
  async function status(role: Role, label: string, call: () => Promise<Response>) {
    const res = await call();
    (server[label] ??= {})[role] = String(res.status);
    writeReport();
    return res.status;
  }

  it('activity log, WhatsApp, API keys and secret tables', async () => {
    for (const role of ROLES) {
      const s = await status(role, 'Read the activity log', () => people[role].fetch('/api/account/activity'));
      expect(s).toBe(role === 'owner' || role === 'admin' ? 200 : 403);
    }
    for (const role of ROLES) {
      const s = await status(role, 'Download the activity log', () =>
        people[role].fetch('/api/account/activity?format=csv'),
      );
      expect(s).toBe(role === 'owner' ? 200 : 403);
    }
    for (const role of ['admin', 'agent', 'viewer'] as const) {
      const s = await status(role, 'Link or relink the phone', () =>
        people[role].fetch('/api/whatsapp/waha', { method: 'POST', body: '{}' }),
      );
      expect(s).toBe(403);
    }
    for (const role of ROLES) {
      const s = await status(role, 'List API keys', () => people[role].fetch('/api/account/api-keys'));
      expect(s).toBe(role === 'owner' ? 200 : 403);
    }
    for (const role of ROLES) {
      const r = await people[role].db.from('api_keys').select('id');
      (server['Read API keys through the data API'] ??= {})[role] = r.error ? 'refused' : 'allowed';
      expect(r.error).not.toBeNull();
      const w = await people[role].db.from('whatsapp_config').select('access_token');
      (server['Read the WhatsApp secret through the data API'] ??= {})[role] = w.error ? 'refused' : 'allowed';
      expect(w.error).not.toBeNull();
    }
    for (const role of ['agent', 'viewer'] as const) {
      const s = await status(role, 'Send a broadcast', () => people[role].fetch('/api/whatsapp/broadcast', { method: 'POST', body: '{}' }));
      expect(s).toBe(403);
    }
    const noSecret = await fetch(`${app()}/api/audit/archive`);
    const withSecret = await fetch(`${app()}/api/audit/archive`, {
      headers: { 'x-cron-secret': inject('e2e').cronSecret },
    });
    check(`Archive job: ${noSecret.status} without the secret, ${withSecret.status} with it`);
    expect(noSecret.status).toBe(401);
    expect(withSecret.status).toBe(200);
    writeReport();
  });
});

describe('activity log', () => {
  it('shows the owner who changed what, refused attempts, and lets them download it', async () => {
    // The agent adds and renames a customer, for the owner to find in the log.
    const ins = await people.agent.db
      .from('contacts')
      .insert({ user_id: people.agent.id, account_id: people.agent.accountId, phone: '919811200003', name: 'Neha Rao' })
      .select('id')
      .single();
    expect(ins.error).toBeNull();
    const upd = await people.agent.db
      .from('contacts')
      .update({ name: 'Neha R.' })
      .eq('id', (ins.data as { id: string }).id);
    expect(upd.error).toBeNull();
    const p = await newPage(people.owner);
    await p.goto(`${app()}/settings?tab=activity`);
    await p.getByRole('heading', { name: 'Activity log' }).waitFor();
    await p.getByTestId('activity-entry').filter({ hasText: 'Ravi Agent' }).first().waitFor({ timeout: 15_000 });
    const text = (await p.getByTestId('activity-entry').allInnerTexts()).join('\n');
    expect(text).toContain('Neha');
    expect(text).toMatch(/was refused/i);
    await snap(p, 'owner', 'activity', 'the agent’s contact changes and the admin’s refused attempts, by name and time');
    check('Owner: activity log shows Ravi Agent creating and changing a contact, and the refused attempts');

    await p.getByTestId('activity-entry').filter({ hasText: 'Neha' }).first().getByRole('button').first().click();
    await snap(p, 'owner', 'activity-entry', 'an entry opened: before and after values');

    const [download] = await Promise.all([
      p.waitForEvent('download', { timeout: 15_000 }),
      p.getByRole('button', { name: 'Download CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^activity-log-.*\.csv$/);
    check(`Owner: Download CSV saved ${download.suggestedFilename()}`);
    await p.context().close();

    const admin = await newPage(people.admin);
    await admin.goto(`${app()}/settings?tab=activity`);
    await admin.getByTestId('activity-entry').filter({ hasText: 'Ravi Agent' }).first().waitFor({ timeout: 15_000 });
    const adminText = (await admin.getByTestId('activity-entry').allInnerTexts()).join('\n');
    expect(adminText).not.toMatch(/was refused/i);
    await snap(admin, 'admin', 'activity-filtered', 'admins see team changes, not the owner-only entries');
    check('Admin: activity log shows team changes but not the owner-only entries (refused attempts, WhatsApp)');
    await admin.context().close();
  });
});
