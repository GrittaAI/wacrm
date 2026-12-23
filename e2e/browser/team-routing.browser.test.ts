// Team routing, agent visibility and AI auto-replies, end to end in a real
// Chromium on the production build (test copy: fresh Postgres, local AWS
// fakes, a stand-in WAHA server, so nothing reaches a real WhatsApp number).
//
//   1. The owner invites three agents and one admin from Settings > Team
//      members; each one opens their link in their own browser and accepts.
//   2. The owner turns on Auto-assign in Settings > Inbox: round robin over
//      the three agents, plus a country rule (+971 to one agent).
//   3. New customers write in on WhatsApp. We record who each chat goes to,
//      what happens when an agent is out of office, and that a follow-up
//      message stays with the same agent.
//   4. Each agent, the admin and the owner open Inbox, Contacts, Enquiries,
//      Clients and Dashboard. We record which customers each one can see,
//      and whether an agent can open another agent's chat by its link.
//   5. AI auto-replies: the owner sets up the AI assistant on the Agents
//      page and turns on auto-reply. With a real provider key (from CI
//      secrets, see team-routing.yml) we record the real replies so a person
//      can judge how human they read. Without one, a stand-in model on
//      localhost checks the wiring only.
//
// Findings go to e2e-screenshots/team-routing/report.md and ai-replies.md.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/team-routing.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/team-routing');
const DESKTOP = { width: 1440, height: 900 };
const WAHA_PORT = 4593;
const WAHA_URL = `http://localhost:${WAHA_PORT}`;
const MODEL_PORT = 4594;
const ROUTING_KEY = `waha_${randomBytes(16).toString('hex')}`;
const WEBHOOK_SECRET = 'e2e-waha-webhook-secret-routing';

interface Member { coach: Coach; name: string; role: 'agent' | 'admin'; phone: string; ctx?: BrowserContext; page?: Page }

let browser: Browser;
let ownerCtx: BrowserContext;
let owner: Page;
let ownerCoach: Coach;
const members: Member[] = [];
const sql = pgClient();
let waha: Server;
let model: Server | null = null;
const wahaCalls: { path: string; body: Record<string, unknown> }[] = [];
const report: string[] = [];
const findings: string[] = [];
const aiLog: string[] = [];
const pageErrors: string[] = [];
let shot = 0;

const app = () => inject('e2e').app;

async function snap(p: Page, name: string, note = '') {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  report.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${note} |`);
  writeReport();
  console.log(`saved ${file}`);
}

function finding(line: string) {
  findings.push(line);
  console.log(`FINDING: ${line}`);
  writeReport();
}

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    ['# Team routing test', '', '## Findings', ...findings.map((f) => `- ${f}`), '',
      '## Screenshots', '| # | File | Page | What it shows |', '|---|---|---|---|', ...report,
      '', `Uncaught page errors: ${pageErrors.length}`, ...pageErrors.slice(0, 40).map((e) => `- ${e}`)].join('\n') + '\n',
  );
  writeFileSync(path.join(OUT, 'ai-replies.md'), ['# AI auto-replies', '', ...aiLog].join('\n') + '\n');
}

// ---- stand-ins ---------------------------------------------------------

function startFakeWaha(): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body: Record<string, unknown> = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
      wahaCalls.push({ path: req.url ?? '/', body });
      res.writeHead(200, { 'content-type': 'application/json' });
      if (/^\/api\/send/.test(req.url ?? '')) {
        res.end(JSON.stringify({ id: `true_x@c.us_3EB0${randomBytes(8).toString('hex').toUpperCase()}` }));
      } else res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(WAHA_PORT, () => resolve(server)));
}

/** A stand-in OpenAI-compatible model, used only when CI has no real key. */
function startFakeModel(): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body: { messages?: { role: string; content: string }[] } = {};
      try { body = JSON.parse(raw); } catch { /* */ }
      const last = [...(body.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
      const text = /human|person|ridiculous|refund/i.test(last)
        ? '[[HANDOFF]]'
        : 'Hi! Thanks for reaching out. (stand-in model reply)';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: Date.now(), model: 'stand-in',
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      }));
    });
  });
  return new Promise((resolve) => server.listen(MODEL_PORT, () => resolve(server)));
}

/** A customer's WhatsApp message arriving through WAHA's signed webhook. */
async function customerSays(phone: string, name: string, text: string) {
  const payload = {
    id: `false_${phone}@c.us_3EB0${randomBytes(8).toString('hex').toUpperCase()}`,
    timestamp: Math.floor(Date.now() / 1000),
    from: `${phone}@c.us`,
    fromMe: false,
    body: text,
    _data: { notifyName: name },
  };
  const body = JSON.stringify({ event: 'message', session: 'default', timestamp: Date.now(), payload });
  const sig = createHmac('sha512', WEBHOOK_SECRET).update(body).digest('hex');
  const res = await fetch(new URL(`/api/waha/webhook/${ROUTING_KEY}`, app()), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-webhook-hmac': sig },
    body,
  });
  expect(res.status).toBe(200);
}

async function conversationOf(phone: string) {
  const r = await sql.query(
    `SELECT c.id, c.assigned_agent_id, p.full_name AS agent
       FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN profiles p ON p.user_id = c.assigned_agent_id
      WHERE ct.phone = $1 AND c.account_id = $2`,
    [phone, ownerCoach.accountId],
  );
  return r.rows[0] as { id: string; assigned_agent_id: string | null; agent: string | null } | undefined;
}

/** Wait until the customer's message is stored (and routing has had its turn). */
async function waitStored(phone: string, count = 1) {
  await expect.poll(async () => {
    const r = await sql.query(
      `SELECT count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
         JOIN contacts ct ON ct.id = c.contact_id
        WHERE ct.phone = $1 AND c.account_id = $2 AND m.sender_type = 'customer'`,
      [phone, ownerCoach.accountId],
    );
    return r.rows[0].n;
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(count);
  // Routing runs right after the message is stored; give it a moment.
  await new Promise((r) => setTimeout(r, 1500));
}

function signIn(ctx: BrowserContext, who: Coach) {
  const cookies = who.cookie.split('; ').map((pair) => {
    const i = pair.indexOf('=');
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
  });
  return ctx.addCookies(cookies);
}

async function newContext(who: Coach) {
  const ctx = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark', timezoneId: 'Asia/Kolkata', permissions: ['clipboard-read', 'clipboard-write'] });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
  await signIn(ctx, who);
  return ctx;
}

/** The switch in the same settings row as `text`. */
function switchBy(p: Page, text: string) {
  return p.getByText(text, { exact: true }).locator('xpath=ancestor::div[.//*[@role="switch"]][1]').getByRole('switch').first();
}

// ---- the customers -----------------------------------------------------

const INDIA = [
  ['919811100001', 'Rohan Gupta', 'Hi, how much is the 12 week program?'],
  ['919811100002', 'Kavya Nair', 'Hello, saw your reel. Do you coach online?'],
  ['919811100003', 'Imran Shaikh', 'Need a diet plan for weight loss'],
  ['919811100004', 'Pooja Desai', 'Is there a women only batch?'],
  ['919811100005', 'Arjun Mehta', 'What time are the live sessions?'],
  ['919811100006', 'Sneha Pillai', 'Can I pay in two parts?'],
] as const;
const UAE = ['971501234567', 'Omar Haddad', 'Hi from Dubai, do you take clients outside India?'] as const;
const AWAY_TEST = ['919811100007', 'Divya Rao', 'Hi, I want to start next week'] as const;
const ALL_CUSTOMERS = [...INDIA.map((c) => c[1]), UAE[1], AWAY_TEST[1]];

const AGENT_NAMES = ['Ravi Kumar', 'Sana Khan', 'Tom Dsouza'] as const;
const ADMIN_NAME = 'Priya Admin';

/** Which test customers appear on the page. */
async function visibleCustomers(p: Page, names: readonly string[] = ALL_CUSTOMERS) {
  const text = await p.locator('main').innerText().catch(async () => p.locator('body').innerText());
  return names.filter((n) => text.includes(n));
}

// ---- setup -------------------------------------------------------------

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  waha = await startFakeWaha();
  ownerCoach = await createCoach('Asha Verma');
  // WhatsApp connected through (stand-in) WAHA, as it would be after the
  // owner links their number in Settings > WhatsApp.
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, provider, phone_number_id, access_token, status, connected_at,
                                  waha_base_url, waha_session, waha_webhook_secret, waha_phone)
     VALUES ($1, $2, 'waha', $3, $4, 'connected', now(), $5, 'default', $6, '919900000000')`,
    [ownerCoach.id, ownerCoach.accountId, ROUTING_KEY, encrypt('e2e-waha-api-key'), WAHA_URL, encrypt(WEBHOOK_SECRET)],
  );
  for (const [i, name] of AGENT_NAMES.entries()) {
    members.push({ coach: await createCoach(name), name, role: 'agent', phone: `+9170000000${i + 1}` });
  }
  members.push({ coach: await createCoach(ADMIN_NAME), name: ADMIN_NAME, role: 'admin', phone: '+917000000009' });

  browser = await chromium.launch();
  ownerCtx = await newContext(ownerCoach);
  owner = await ownerCtx.newPage();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => waha?.close(r));
  if (model) await new Promise((r) => model!.close(r));
  await sql.end();
});

const agents = () => members.filter((m) => m.role === 'agent');
const byName = (n: string) => members.find((m) => m.name === n)!;

// ---- 1. team ------------------------------------------------------------

describe('1. owner invites the team from Settings', () => {
  it('invites three agents and one admin, and each accepts in their own browser', async () => {
    await owner.goto(`${app()}/settings?tab=members`);
    await owner.getByRole('button', { name: 'Invite member' }).first().waitFor({ timeout: 30_000 });
    await snap(owner, 'members-before', 'Owner: Team members before inviting anyone');

    let staleSeen = false;
    for (const m of members) {
      await owner.getByRole('button', { name: 'Invite member' }).first().click();
      const dialog = owner.getByRole('dialog');
      if (m !== members[0]) {
        // Done closes the dialog without clearing it, so reopening can show the last invite again.
        const fresh = await dialog.locator('#invite-phone').waitFor({ timeout: 4_000 }).then(() => true, () => false);
        if (fresh && m === members[1]) finding('Invite member opened an empty form for the second teammate');
        if (!fresh) {
          if (!staleSeen) {
            staleSeen = true;
            await snap(owner, 'invite-dialog-stale', 'Owner: pressing Invite member again shows the previous invite link, not a new form');
            finding('BUG: after Done, pressing "Invite member" again reopens the old "Invite sent" screen with the previous link, so a second teammate cannot be invited until the page is reloaded or the dialog is closed with X/Esc');
          }
          await owner.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
          await owner.getByRole('button', { name: 'Invite member' }).first().click();
        }
      }
      await dialog.locator('#invite-phone').fill(m.phone);
      if (m.role === 'admin') {
        await dialog.getByRole('combobox').first().click();
        await owner.getByRole('option', { name: 'Admin' }).click();
      }
      if (m === members[0]) await snap(owner, 'invite-dialog', 'Owner: invite dialog for an agent');
      await dialog.getByRole('button', { name: 'Send invite on WhatsApp' }).click();
      const link = dialog.locator('input[readonly], input').filter({ hasNot: owner.locator('#invite-phone') });
      await expect.poll(async () => {
        for (const v of await link.evaluateAll((els) => (els as HTMLInputElement[]).map((e) => e.value))) if (v.includes('/join/')) return v;
        return '';
      }, { timeout: 15_000 }).toContain('/join/');
      const url = (await link.evaluateAll((els) => (els as HTMLInputElement[]).map((e) => e.value))).find((v) => v.includes('/join/'))!;
      if (m === members[0]) await snap(owner, 'invite-created', 'Owner: invite link created (sent to the stand-in WhatsApp)');
      await dialog.getByRole('button', { name: 'Done' }).click();

      m.ctx = await newContext(m.coach);
      m.page = await m.ctx.newPage();
      await m.page.goto(url.replace(/^https?:\/\/[^/]+/, app()));
      await m.page.getByRole('button', { name: 'Accept invitation' }).waitFor({ timeout: 30_000 });
      if (m === members[0]) await snap(m.page, 'agent-join-page', `${m.name}: the invite page`);
      await m.page.getByRole('button', { name: 'Accept invitation' }).click();
      await m.page.waitForURL(/\/dashboard/, { timeout: 30_000 });
    }

    const r = await sql.query(`SELECT p.full_name, p.account_role FROM profiles p WHERE p.account_id = $1 ORDER BY p.full_name`, [ownerCoach.accountId]);
    finding(`Team after invites: ${r.rows.map((x) => `${x.full_name} (${x.account_role})`).join(', ')}`);
    expect(r.rows.length).toBe(5);

    await owner.goto(`${app()}/settings?tab=members`);
    await owner.getByText('Tom Dsouza').first().waitFor({ timeout: 20_000 });
    await snap(owner, 'members-after', 'Owner: Team members with 3 agents and 1 admin');
  });
});

// ---- 2. auto-assign rule ------------------------------------------------

describe('2. owner sets up auto-assign in Settings > Inbox', () => {
  it('turns on round robin over the three agents with a +971 rule for Sana', async () => {
    await owner.goto(`${app()}/settings?tab=inbox`);
    await owner.getByText('Auto-assign new chats').first().waitFor({ timeout: 30_000 });
    await owner.getByText('Auto-assign new chats').first().scrollIntoViewIfNeeded();
    await snap(owner, 'auto-assign-off', 'Owner: Auto-assign card, off');

    const enable = switchBy(owner, 'Auto-assign');
    await enable.click();
    await expect.poll(() => enable.getAttribute('aria-checked')).toBe('true');
    for (const n of AGENT_NAMES) await owner.getByRole('button', { name: n }).first().click();
    await owner.getByRole('button', { name: 'Add country rule' }).click();
    await owner.getByLabel('Country codes').fill('+971');
    await owner.getByRole('button', { name: 'Sana Khan' }).nth(1).click();
    await owner.getByText('Route by country code').scrollIntoViewIfNeeded();
    await snap(owner, 'auto-assign-rules', 'Owner: round robin over Ravi, Sana, Tom; +971 goes to Sana');
    await owner.getByRole('button', { name: 'Save rules' }).click();
    await owner.getByText('Auto-assign rules saved').first().waitFor({ timeout: 15_000 });

    const r = await sql.query(`SELECT auto_assign FROM accounts WHERE id = $1`, [ownerCoach.accountId]);
    finding(`Saved auto-assign settings: mode ${r.rows[0].auto_assign.mode}, pool of ${r.rows[0].auto_assign.agent_ids.length} agents, ${r.rows[0].auto_assign.country_rules.length} country rule(s)`);
    expect(r.rows[0].auto_assign.enabled).toBe(true);
  });
});

// ---- 3. routing ----------------------------------------------------------

const routed: Record<string, string | null> = {};

describe('3. new chats arrive on WhatsApp', () => {
  it('sends each new chat to an agent', async () => {
    await customerSays(UAE[0], UAE[1], UAE[2]);
    await waitStored(UAE[0]);
    for (const c of INDIA) {
      await customerSays(c[0], c[1], c[2]);
      await waitStored(c[0]);
    }
    for (const [phone, name] of [UAE, ...INDIA]) routed[name] = (await conversationOf(phone))?.agent ?? null;
    finding(`Who each new chat went to: ${Object.entries(routed).map(([c, a]) => `${c} → ${a ?? 'nobody'}`).join('; ')}`);
    const counts = Object.fromEntries(AGENT_NAMES.map((a) => [a, Object.values(routed).filter((x) => x === a).length]));
    finding(`Chats per agent: ${Object.entries(counts).map(([a, n]) => `${a} ${n}`).join(', ')}; owner and admin got ${Object.values(routed).filter((x) => x && !AGENT_NAMES.includes(x as never)).length}`);
    expect(routed[UAE[1]]).toBe('Sana Khan');
    expect(Object.values(routed).every((a) => a && AGENT_NAMES.includes(a as never))).toBe(true);
    expect(Math.max(...Object.values(counts)) - Math.min(...Object.values(counts))).toBeLessThanOrEqual(1);
  });

  it('keeps a follow-up message with the same agent', async () => {
    const before = (await conversationOf(INDIA[0][0]))?.agent;
    await customerSays(INDIA[0][0], INDIA[0][1], 'Also, do you give a diet chart?');
    await waitStored(INDIA[0][0], 2);
    const after = (await conversationOf(INDIA[0][0]))?.agent;
    finding(`Follow-up from ${INDIA[0][1]}: was ${before}, still ${after}`);
    expect(after).toBe(before);
  });

  it('skips an agent who marks themselves out of office', async () => {
    const tom = byName('Tom Dsouza');
    await tom.page!.goto(`${app()}/settings?tab=profile`);
    await tom.page!.getByText('Out of office', { exact: true }).first().waitFor({ timeout: 30_000 });
    await tom.page!.getByRole('button', { name: 'Out of office' }).first().click();
    await tom.page!.getByRole('button', { name: '1 day' }).click();
    await tom.page!.getByText(/Out of office until/).first().waitFor({ timeout: 15_000 });
    await snap(tom.page!, 'tom-out-of-office', 'Tom: marked himself out of office for 1 day');

    await customerSays(AWAY_TEST[0], AWAY_TEST[1], AWAY_TEST[2]);
    await waitStored(AWAY_TEST[0]);
    routed[AWAY_TEST[1]] = (await conversationOf(AWAY_TEST[0]))?.agent ?? null;
    finding(`With Tom out of office, ${AWAY_TEST[1]} went to ${routed[AWAY_TEST[1]]}`);
    expect(routed[AWAY_TEST[1]]).not.toBe('Tom Dsouza');
    expect(routed[AWAY_TEST[1]]).toBeTruthy();
  });

  it('shows the assignments in the owner\'s Inbox', async () => {
    // One coaching client, so the Clients page has someone on it.
    const kavya = await sql.query(`SELECT id FROM contacts WHERE phone = $1 AND account_id = $2`, [INDIA[1][0], ownerCoach.accountId]);
    const res = await ownerCoach.fetch('/api/coaching/clients', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contactId: kavya.rows[0].id, packageName: '12-week fat loss', startDate: new Date().toISOString().slice(0, 10), lengthWeeks: 12, checkinWeekday: 1, checkinTime: '09:00', goal: 'Lose 6 kg', startWeightKg: 72, goalWeightKg: 66, sendWelcome: false }),
    });
    finding(`Made ${INDIA[1][1]} a coaching client (status ${res.status})`);

    await owner.goto(`${app()}/inbox`);
    await owner.getByText(INDIA[0][1]).first().waitFor({ timeout: 30_000 });
    await snap(owner, 'owner-inbox', 'Owner: Inbox shows all 8 chats');
    const conv = await conversationOf(INDIA[0][0]);
    await owner.goto(`${app()}/inbox?c=${conv!.id}`);
    await owner.getByText('Also, do you give a diet chart?').first().waitFor({ timeout: 30_000 });
    await snap(owner, 'owner-chat-assignee', `Owner: ${INDIA[0][1]}'s chat, assigned to ${conv!.agent}`);
  });
});

// ---- 4. who sees what ------------------------------------------------------

const PAGES = ['inbox', 'contacts', 'enquiries', 'clients', 'dashboard'] as const;

async function survey(who: string, p: Page, coach: Coach, mine: string[]) {
  const seen: Record<string, string[]> = {};
  for (const name of PAGES) {
    await p.goto(`${app()}/${name}`);
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.waitForTimeout(2500);
    seen[name] = await visibleCustomers(p);
    await snap(p, `${who.toLowerCase().replace(/\W+/g, '-')}-${name}`, `${who}: ${name} shows ${seen[name].length} of 8 test customers`);
  }
  // The same, straight from the data the browser is allowed to read.
  const count = async (table: string) => {
    const r = await coach.db.from(table).select('id');
    return r.error ? `error (${r.error.message})` : String((r.data as unknown[]).length);
  };
  const data = {
    conversations: await count('conversations'),
    messages: await count('messages'),
    contacts: await count('contacts'),
    deals: await count('deals'),
    coaching_clients: await count('coaching_clients'),
  };
  finding(`${who} (${mine.length} chats assigned): Inbox shows [${seen.inbox.join(', ')}]; Contacts shows ${seen.contacts.length}/8; Enquiries shows ${seen.enquiries.length}/8; Clients shows [${seen.clients.join(', ')}]; Dashboard names ${seen.dashboard.length}. Readable rows: ${Object.entries(data).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return { seen, data };
}

describe('4. what each person can see', () => {
  it('each agent sees only their own chats in the Inbox', async () => {
    for (const a of agents()) {
      const mine = Object.entries(routed).filter(([, ag]) => ag === a.name).map(([c]) => c);
      const { seen } = await survey(a.name, a.page!, a.coach, mine);
      expect([...seen.inbox].sort()).toEqual([...mine].sort());
    }
  });

  it('an agent cannot open another agent\'s chat by its link', async () => {
    const ravi = byName('Ravi Kumar');
    const other = Object.entries(routed).find(([, ag]) => ag && ag !== 'Ravi Kumar')!;
    const phone = [...INDIA, UAE, AWAY_TEST].find((c) => c[1] === other[0])![0];
    const conv = await conversationOf(phone);
    await ravi.page!.goto(`${app()}/inbox?c=${conv!.id}`);
    await ravi.page!.waitForTimeout(3000);
    const firstText = [...INDIA, UAE, AWAY_TEST].find((c) => c[1] === other[0])![2];
    const leaked = (await ravi.page!.locator('body').innerText()).includes(firstText);
    await snap(ravi.page!, 'ravi-opens-other-chat-link', `Ravi opens ${other[0]}'s chat link (assigned to ${other[1]})`);
    const msgs = await ravi.coach.db.from('messages').select('id').eq('conversation_id', conv!.id);
    finding(`Ravi opening ${other[0]}'s chat link (${other[1]}'s): message text on screen ${leaked ? 'YES' : 'no'}; messages readable ${(msgs.data as unknown[] | null)?.length ?? 0}`);
    expect(leaked).toBe(false);
  });

  it('the admin and owner see every chat', async () => {
    const priya = byName(ADMIN_NAME);
    const { seen } = await survey(ADMIN_NAME, priya.page!, priya.coach, []);
    expect(seen.inbox.length).toBe(8);
    const o = await survey('Asha (owner)', owner, ownerCoach, []);
    expect(o.seen.inbox.length).toBe(8);
  });
});

// ---- 5. AI auto-replies ----------------------------------------------------

interface Provider { label: string; provider: 'openai' | 'anthropic' | 'openai_compatible'; key: string; model: string; baseUrl?: string; real: boolean }

function pickProvider(): Provider {
  const e = process.env;
  if (e.LLM_API_KEY) {
    const k = e.LLM_API_KEY.trim();
    const m = e.AI_TEST_MODEL;
    if (k.startsWith('nvapi-')) return { label: 'LLM_API_KEY (NVIDIA NIM key)', provider: 'openai_compatible', key: k, model: m || 'meta/llama-3.3-70b-instruct', baseUrl: 'https://integrate.api.nvidia.com/v1', real: true };
    if (k.startsWith('gsk_')) return { label: 'LLM_API_KEY (Groq key)', provider: 'openai_compatible', key: k, model: m || 'llama-3.3-70b-versatile', baseUrl: 'https://api.groq.com/openai/v1', real: true };
    if (k.startsWith('sk-ant-')) return { label: 'LLM_API_KEY (Anthropic key)', provider: 'anthropic', key: k, model: m || 'claude-haiku-4-5-20251001', real: true };
    if (k.startsWith('sk-or-')) return { label: 'LLM_API_KEY (OpenRouter key)', provider: 'openai_compatible', key: k, model: m || 'meta-llama/llama-3.3-70b-instruct', baseUrl: 'https://openrouter.ai/api/v1', real: true };
    if (k.startsWith('AIza')) return { label: 'LLM_API_KEY (Google Gemini key)', provider: 'openai_compatible', key: k, model: m || 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', real: true };
    if (k.startsWith('xai-')) return { label: 'LLM_API_KEY (xAI key)', provider: 'openai_compatible', key: k, model: m || 'grok-3-mini', baseUrl: 'https://api.x.ai/v1', real: true };
    if (k.startsWith('sk-')) return { label: 'LLM_API_KEY (OpenAI key)', provider: 'openai', key: k, model: m || 'gpt-4.1-mini', real: true };
    finding('LLM_API_KEY is set but its format matches no provider this test knows (NVIDIA, Groq, OpenAI, Anthropic, OpenRouter, Gemini, xAI), so the stand-in model was used');
  }
  if (e.AI_TEST_API_KEY) return { label: 'AI_TEST_API_KEY', provider: (e.AI_TEST_PROVIDER as Provider['provider']) || 'openai_compatible', key: e.AI_TEST_API_KEY, model: e.AI_TEST_MODEL || 'llama-3.3-70b-versatile', baseUrl: e.AI_TEST_BASE_URL || 'https://api.groq.com/openai/v1', real: true };
  if (e.OPENAI_API_KEY) return { label: 'OPENAI_API_KEY', provider: 'openai', key: e.OPENAI_API_KEY, model: e.AI_TEST_MODEL || 'gpt-4.1-mini', real: true };
  if (e.ANTHROPIC_API_KEY) return { label: 'ANTHROPIC_API_KEY', provider: 'anthropic', key: e.ANTHROPIC_API_KEY, model: e.AI_TEST_MODEL || 'claude-haiku-4-5-20251001', real: true };
  if (e.GROQ_API_KEY) return { label: 'GROQ_API_KEY', provider: 'openai_compatible', key: e.GROQ_API_KEY, model: e.AI_TEST_MODEL || 'llama-3.3-70b-versatile', baseUrl: 'https://api.groq.com/openai/v1', real: true };
  if (e.GEMINI_API_KEY) return { label: 'GEMINI_API_KEY', provider: 'openai_compatible', key: e.GEMINI_API_KEY, model: e.AI_TEST_MODEL || 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', real: true };
  return { label: 'none (stand-in model on localhost)', provider: 'openai_compatible', key: 'stand-in-key', model: 'stand-in', baseUrl: `http://localhost:${MODEL_PORT}/v1`, real: false };
}

const BUSINESS = 'We are Asha Verma Fitness, an online fitness coach in India. Our 12-week online coaching costs Rs 9,999: custom diet and workout plan, weekly check-ins on WhatsApp, a 15-minute free call to start. A women-only batch starts on the 1st of every month. Veg, eggetarian and non-veg diet plans. Payment can be split into two parts. We coach clients anywhere, online.';
const HUMAN_TONE = ' Write like a friendly member of Asha\'s team texting on WhatsApp: short, casual, one or two sentences, no lists, no "As an AI". Use the customer\'s language (Hinglish if they write Hinglish).';

let ai: Provider;

async function aiReplyFor(phone: string, since: number, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const r = await sql.query(
      `SELECT m.content_text, m.ai_generated, m.status FROM messages m JOIN conversations c ON c.id = m.conversation_id
         JOIN contacts ct ON ct.id = c.contact_id
        WHERE ct.phone = $1 AND c.account_id = $2 AND m.sender_type <> 'customer' AND m.created_at > to_timestamp($3 / 1000.0)
        ORDER BY m.created_at`,
      [phone, ownerCoach.accountId, since],
    ).catch(async () => sql.query(
      `SELECT m.content AS content_text FROM messages m JOIN conversations c ON c.id = m.conversation_id
         JOIN contacts ct ON ct.id = c.contact_id
        WHERE ct.phone = $1 AND c.account_id = $2 AND m.sender_type <> 'customer' AND m.created_at > to_timestamp($3 / 1000.0)
        ORDER BY m.created_at`,
      [phone, ownerCoach.accountId, since],
    ));
    if (r.rows.length) return r.rows.map((x) => `${x.content_text as string}${x.status === 'failed' ? ' [send failed]' : ''}`).join(' / ');
    const conv = await sql.query(
      `SELECT c.ai_autoreply_disabled FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE ct.phone = $1 AND c.account_id = $2`,
      [phone, ownerCoach.accountId],
    );
    if (conv.rows[0]?.ai_autoreply_disabled) return '(handed off to a human, no reply sent)';
    await new Promise((res) => setTimeout(res, 1000));
  }
  return '(no reply)';
}

async function chat(phone: string, name: string, lines: string[]) {
  aiLog.push(`### ${name}`);
  for (const line of lines) {
    const t0 = Date.now() - 500;
    await customerSays(phone, name, line);
    const reply = await aiReplyFor(phone, t0);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    aiLog.push(`- **Customer:** ${line}`, `  - **AI (${secs}s):** ${reply}`);
    writeReport();
  }
  aiLog.push('');
}

describe('5. AI auto-replies', () => {
  it('owner turns auto-assign off and sets up the AI assistant', async () => {
    ai = pickProvider();
    if (!ai.real) model = await startFakeModel();
    finding(`AI provider for this run: ${ai.label}${ai.real ? ` (${ai.provider}, model ${ai.model})` : ''}`);
    aiLog.push(`Provider: ${ai.label}${ai.real ? `, ${ai.provider}, model ${ai.model}` : ''}`, '');

    await owner.goto(`${app()}/settings?tab=inbox`);
    await owner.getByText('Auto-assign new chats').first().waitFor({ timeout: 30_000 });
    const enable = switchBy(owner, 'Auto-assign');
    await enable.click();
    await expect.poll(() => enable.getAttribute('aria-checked')).toBe('false');
    await owner.getByRole('button', { name: 'Save rules' }).click();
    await owner.getByText('Auto-assign rules saved').first().waitFor({ timeout: 15_000 });

    await owner.goto(`${app()}/agents`);
    await owner.getByRole('tab', { name: /setup/i }).click().catch(() => {});
    await owner.locator('#ai-model').waitFor({ timeout: 30_000 });
    if (ai.real) {
      // Check the key with the app's own "Test key" endpoint, and find a model this key can use.
      let candidates = [ai.model];
      if (ai.label.includes('NVIDIA') && !process.env.AI_TEST_MODEL) {
        // The public catalogue needs no key. Prefer well-known chat models that NVIDIA lists today.
        const listed: string[] = await fetch('https://integrate.api.nvidia.com/v1/models').then((r) => r.json()).then((d) => (d.data ?? []).map((m: { id: string }) => m.id)).catch(() => []);
        finding(`NVIDIA's catalogue (${listed.length}): ${listed.join(', ')}`);
        // Ask NVIDIA directly with a 5-token ping per model (retired ones answer 410) and keep the ones that work.
        const prefer = [/llama-4/, /llama-3\.3/, /gpt-oss-120b/, /qwen3/, /mistral/, /gemma/, /llama/, /instruct|chat|-it$/];
        const ranked = [...listed].sort((a, b) => (prefer.findIndex((r) => r.test(a)) + 99) % 99 - (prefer.findIndex((r) => r.test(b)) + 99) % 99);
        const status: string[] = [];
        const working: string[] = [];
        for (const model of ranked.slice(0, 40)) {
          if (/embed|rerank|guard|safety|reward|vision|vlm|parse|ocr|clip|retriever|tts|asr/i.test(model)) continue;
          const st = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
            method: 'POST',
            headers: { authorization: `Bearer ${ai.key}`, 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 5 }),
            signal: AbortSignal.timeout(20_000),
          }).then((r) => r.status).catch(() => 0);
          status.push(`${model} ${st}`);
          if (st === 200) working.push(model);
          if (working.length >= 3) break;
        }
        finding(`NVIDIA ping per model: ${status.join(', ')}`);
        candidates = working.length ? working : [ai.model];
      }
      const tried: string[] = [];
      let ok = false;
      for (const model of candidates) {
        const res = await owner.evaluate(async (b) => {
          const r = await fetch('/api/ai/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
          return { status: r.status, text: (await r.text()).slice(0, 300) };
        }, { provider: ai.provider, model, base_url: ai.baseUrl, api_key: ai.key });
        tried.push(`${model}: ${res.status} ${res.text.split(ai.key).join('***')}`);
        if (res.status === 200) { ai.model = model; ok = true; break; }
      }
      finding(`Key check through the app's Test key endpoint: ${tried.join(' | ')}`);
      if (!ok) finding('The key did not pass the app\'s own key check with any model tried, so the AI could not be saved');
    }
    await owner.getByText('Provider', { exact: true }).locator('xpath=..').getByRole('combobox').click();
    const label = ai.provider === 'openai' ? /^OpenAI$/ : ai.provider === 'anthropic' ? /Anthropic/ : /compatible/i;
    await owner.getByRole('option', { name: label }).click();
    await owner.locator('#ai-model').fill(ai.model);
    if (ai.baseUrl && ai.provider === 'openai_compatible') await owner.locator('#ai-base-url').fill(ai.baseUrl);
    await owner.locator('#ai-key').fill(ai.key); // a password box: never shown on screen
    await owner.locator('#ai-prompt').fill(BUSINESS);
    const assistant = switchBy(owner, 'Enable AI assistant');
    if ((await assistant.getAttribute('aria-checked')) !== 'true') await assistant.click();
    const auto = switchBy(owner, 'Auto-reply to inbound messages');
    if ((await auto.getAttribute('aria-checked')) !== 'true') await auto.click();
    await owner.locator('#ai-max').fill('5');
    await expect.poll(() => owner.locator('#ai-key').getAttribute('type')).toBe('password');
    await snap(owner, 'ai-setup', 'Owner: AI setup with auto-reply on (key hidden)');
    await owner.getByRole('button', { name: 'Save', exact: true }).click();
    await new Promise((r) => setTimeout(r, 2500));
    const toasts = await owner.locator('[data-sonner-toast]').allInnerTexts().catch(() => [] as string[]);
    if (toasts.length) finding(`After pressing Save on the AI setup: ${toasts.map((x) => x.replace(/\s+/g, ' ').trim()).join(' | ').split(ai.key).join('***')}`);
    await snap(owner, 'ai-setup-after-save', 'Owner: AI setup right after Save');
    await expect.poll(async () => (await sql.query(`SELECT auto_reply_enabled FROM ai_configs WHERE account_id = $1`, [ownerCoach.accountId])).rows[0]?.auto_reply_enabled ?? false, { timeout: 30_000 }).toBe(true);
    await snap(owner, 'ai-setup-saved', 'Owner: AI setup saved');
    await owner.getByText('Hand off to', { exact: true }).scrollIntoViewIfNeeded();
    await snap(owner, 'ai-handoff-option', 'Owner: where hand-offs go');
  }, 600_000);

  it('answers new customers on WhatsApp (business facts only)', async () => {
    await chat('919822200001', 'Nikhil Joshi', ['Hi, saw your reel on Instagram. How much is the 12 week coaching?', 'Ok and what do I get in that?']);
    await chat('919822200002', 'Deepa Kulkarni', ['bhai mera weight 92 kg hai, 3 mahine me kitna kam ho sakta hai?']);
    await chat('919822200003', 'Farah Ali', ['Do you have a women only batch? I am vegetarian btw']);
    await chat('919822200004', 'Manoj Patil', ['hello', 'can i pay half now and half next month']);
    await chat('919822200005', 'Ritu Sharma', ['Can I talk to a real person please?']);
    await chat('919822200006', 'Karthik Rao', ['I paid last week and nobody has contacted me. This is ridiculous.']);
    const conv = await conversationOf('919822200001');
    await owner.goto(`${app()}/inbox?c=${conv!.id}`);
    await owner.getByText('How much is the 12 week coaching?', { exact: false }).first().waitFor({ timeout: 30_000 });
    await snap(owner, 'ai-chat-nikhil', 'Owner: an AI-answered chat in the Inbox');
    const ritu = await conversationOf('919822200005');
    await owner.goto(`${app()}/inbox?c=${ritu!.id}`);
    await owner.getByText('real person', { exact: false }).first().waitFor({ timeout: 30_000 });
    await snap(owner, 'ai-chat-handoff', 'Owner: chat the AI handed to a human');
  });

  it('answers again with a "write like a person" instruction', async () => {
    if (!ai.real) return;
    await owner.goto(`${app()}/agents`);
    await owner.getByRole('tab', { name: /setup/i }).click().catch(() => {});
    await owner.locator('#ai-prompt').waitFor({ timeout: 30_000 });
    await owner.locator('#ai-prompt').fill(BUSINESS + HUMAN_TONE);
    await owner.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await sql.query(`SELECT system_prompt FROM ai_configs WHERE account_id = $1`, [ownerCoach.accountId])).rows[0]?.system_prompt ?? '', { timeout: 30_000 }).toContain('texting on WhatsApp');
    aiLog.push('## Same questions, with a "write like a person" line added to Business context', '');
    await chat('919833300001', 'Nikhil J (2)', ['Hi, saw your reel on Instagram. How much is the 12 week coaching?', 'Ok and what do I get in that?']);
    await chat('919833300002', 'Deepa K (2)', ['bhai mera weight 92 kg hai, 3 mahine me kitna kam ho sakta hai?']);
    await chat('919833300003', 'Farah A (2)', ['Do you have a women only batch? I am vegetarian btw']);
  });

  it('gives each chat the AI handed off to an agent, who can see it', async () => {
    const seen: boolean[] = [];
    for (const [phone, name] of [['919822200005', 'Ritu Sharma'], ['919822200006', 'Karthik Rao']] as const) {
      const conv = await conversationOf(phone);
      const handedOff = (await sql.query(`SELECT ai_autoreply_disabled FROM conversations WHERE id = $1`, [conv?.id])).rows[0]?.ai_autoreply_disabled;
      if (!handedOff) { finding(`${name}: the AI did not hand this chat off, so there was nothing to route`); continue; }
      const agent = members.find((m) => m.name === conv?.agent);
      let sees = false;
      if (agent?.page) {
        await agent.page.goto(`${app()}/inbox`);
        await agent.page.getByText(name).first().waitFor({ timeout: 15_000 }).catch(() => {});
        sees = (await agent.page.locator('main').innerText()).includes(name);
        await snap(agent.page, `handoff-${name.split(' ')[0].toLowerCase()}-agent-inbox`, `${agent.name}: Inbox after the AI handed ${name}'s chat over`);
      }
      seen.push(sees);
      finding(`AI hand-off: ${name}'s chat went to ${conv?.agent ?? 'nobody'}; that agent sees it in their Inbox: ${sees ? 'yes' : 'no'}`);
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
  });

  it('does not auto-reply when auto-assign gives the chat to an agent', async () => {
    await owner.goto(`${app()}/settings?tab=inbox`);
    await owner.getByText('Auto-assign new chats').first().waitFor({ timeout: 30_000 });
    const enable = switchBy(owner, 'Auto-assign');
    await enable.click();
    await owner.getByRole('button', { name: 'Save rules' }).click();
    await owner.getByText('Auto-assign rules saved').first().waitFor({ timeout: 15_000 });
    const t0 = Date.now() - 500;
    await customerSays('919844400001', 'Gaurav Sen', 'Hi, how much is the coaching?');
    await waitStored('919844400001');
    const reply = await aiReplyFor('919844400001', t0, 20_000);
    const agent = (await conversationOf('919844400001'))?.agent;
    finding(`With auto-assign and AI auto-reply both on: chat went to ${agent ?? 'nobody'}; AI reply: ${reply}`);
    aiLog.push('### With auto-assign on too', `- Gaurav Sen's chat went to ${agent}; AI reply: ${reply}`, '');
    writeReport();
  });
});
