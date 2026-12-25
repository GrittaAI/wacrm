// Lead source (part 5): the TESTER's own run, written apart from the
// coder's lead-source.browser.test.ts and covering what it doesn't.
//
// One account (rupees) with an owner, an admin, an agent and a viewer.
//
//   - Returning people: Tara Shah first comes from a Meta ad (signed
//     Cloud API webhook), her card is lost 10 days ago, then she sends a
//     plain WhatsApp message: her contact stays "Meta ad" with the ad,
//     her new card is "WhatsApp". Omar Khan (Meta ad) later sends the
//     website form: contact stays Meta ad, new card Website with utm
//     tags. Wen Li comes from the website form first and later taps an
//     ad: contact stays Website, new card Meta ad.
//   - The website form from the browser side: the admin sets it up
//     (allowed site, a bad entry refused); a site not on the list gets
//     the snippet's error and no contact; posts with no Origin, too
//     large (declared and chunked), no phone, a junk phone, a bad email,
//     an unknown key; script tags in name, message and utm tags show as
//     text on the card, in Contacts, the note and Activity; a new form
//     code stops the old snippet; the rate limits per visitor and per
//     form (thresholds reported).
//   - Added by hand (Contacts and a card on a custom board), a CSV
//     import, a card given its own source (Other with a note) in the
//     card form, the public API with and without lead_source.
//   - Referral with its referrer (and one whose referrer was deleted),
//     Other with a note.
//   - Filters with search and tags; ?source= through reload and board
//     tabs; empty states.
//   - Dashboard "Leads by source" per role (owner / agent / viewer)
//     against the cards each can see, 90 / 30 / 7 days, the shimmer,
//     and where its column headings sit.
//   - Website form hidden from agent and viewer (screen and database).
//   - Phone: the lead source editor fits on screen and its controls are
//     44px; dark and light; Spanish strings swapped into chips, filter,
//     editor and tile.
//   - No polling: no data calls over 20 s idle on Boards and Dashboard
//     (the presence heartbeat, older than this part, counted apart).
//
// Round 2 (the coder's fixes for this run's findings, now asserted):
// the tile's headings sit over their columns and Spanish words fit on a
// phone; a chunked post is held to the 16 KB cap (413); an empty
// allowed-websites list accepts nothing (403) and Settings says so; the
// per-visitor limit ignores a made-up X-Real-IP; Contacts keeps
// ?source= in the address; the API's default source is Other.
//
// Screenshots and report.md go to e2e-screenshots/lead-source-qa/.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/lead-source-qa.browser.test.ts
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { generateApiKey } from '@/lib/api-keys/keys';
import es from '../../messages/es.json';
import { createCoach, pgClient, type Coach } from '../session';
import { sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-source-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const PNID = `e2e-pnid-lsqa-${randomUUID().slice(0, 8)}`;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
type Who = Role | 'visitor';
const NAMES: Record<Role, string> = { owner: 'Uma Owner', admin: 'Arif Admin', agent: 'Gita Agent', viewer: 'Vera Viewer' };

const TARA = { name: 'Tara Shah', wa: '919822700001', ad: 'Monsoon shred 8-week' };
const OMAR = { name: 'Omar Khan', wa: '919822700002', ad: 'Ramadan fit plan' };
const WEN = { name: 'Wen Li', phone: '98227 00003', wa: '919822700003', ad: 'Desk-job posture fix' };
const MALLORY_NAME = '<img src=x onerror="window.__xss=1">Mallory <script>window.__xss=2</script>';
const MALLORY_MSG = '<b>bold?</b><script>window.__xss=3</script> hi';
const MALLORY_UTM = '<script>window.__xss=4</script>camp';
const UTM = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'pt-delhi' };

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let site: Server;
let evil: Server;
let siteOrigin = '';
let evilOrigin = '';
let snippet = '';
let oldSnippet = '';
let formKey = '';
let apiKey = '';
let ptBoard = '';
let kabir = '';
const ids: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const findings: string[] = [];
const notes: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;
const acct = () => people.owner.accountId;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Lead source (part 5): tester browser run',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Findings',
      ...(findings.length ? findings.map((c) => `- ${c}`) : ['- none']),
      '',
      '## Notes (measurements)',
      ...notes.map((c) => `- ${c}`),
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
function note(text: string) {
  notes.push(text);
  writeReport();
}

async function settle(p: Page) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
}

async function snap(p: Page, who: Who, name: string, what: string) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  const where = p.url().replace(app(), '').replace(siteOrigin, '(coach site)').replace(evilOrigin, '(other site)');
  shots.push(`| ${n} | ${file} | ${where} | ${who === 'visitor' ? 'Visitor' : `${NAMES[who]} (${who})`}: ${what} |`);
  writeReport();
}

async function newPage(who: Coach | null, opts: { phone?: boolean; scheme?: 'dark' | 'light'; clipboard?: boolean } = {}): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: opts.scheme ?? 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
  if (opts.clipboard) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: app() });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who?.name ?? 'visitor'} ${p.url()}: ${e.message}`)));
  if (who) {
    await ctx.addCookies(
      who.cookie.split('; ').map((pair) => {
        const i = pair.indexOf('=');
        return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
      }),
    );
  }
  const p = await ctx.newPage();
  if (opts.scheme === 'light') await p.addInitScript(() => localStorage.setItem('wacrm.mode', 'light'));
  return p;
}

const oppBoard = (p: Page) => p.getByTestId('opportunity-board');
const pipeBoard = (p: Page) => p.getByTestId('pipeline-board');
const contactsTable = (p: Page) => p.locator('main table tbody');
const sheet = (p: Page) => p.locator('[data-slot="sheet-content"]').last();
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));

/** The chips on the cards a board shows, as "name=source", sorted. */
async function chipsOn(p: Page, testId: 'opportunity-board' | 'pipeline-board'): Promise<string[]> {
  return p
    .getByTestId(testId)
    .locator('[data-card-id]')
    .evaluateAll((cards) =>
      cards
        .map((c) => {
          const chip = c.querySelector('[data-lead-source]');
          const label = c.querySelector('[aria-label^="Open "]')?.getAttribute('aria-label')?.replace(/^Open /, '');
          const title = label ?? (c.textContent ?? '').trim().slice(0, 30);
          return `${title}=${chip?.getAttribute('data-lead-source') ?? 'none'}`;
        })
        .sort(),
    );
}

async function pickFilter(p: Page, label: string) {
  await p.getByTestId('lead-source-filter').first().click();
  await p.getByRole('option', { name: label, exact: true }).click();
}

async function openCardById(p: Page, dealId: string) {
  const card = oppBoard(p).locator(`[data-card-id="${dealId}"]`);
  await card.waitFor({ timeout: 20_000 });
  await card.locator('[aria-label^="Open "]').first().click();
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
}

async function openContact(p: Page, name: string) {
  await p.goto(`${app()}/contacts`);
  await contactsTable(p).getByText(name, { exact: false }).first().click({ timeout: 20_000 });
  await sheet(p).getByTestId('lead-source-field').waitFor({ timeout: 15_000 });
}

/** Every visible control under `root` smaller than a fingertip. */
async function smallTargets(p: Page, root: string): Promise<string[]> {
  return p.evaluate(
    ([min, rootSel]) => {
      const sel = 'button, a[href], select, input, textarea, [role="button"], [role="tab"], [role="option"], [role="combobox"]';
      const out: string[] = [];
      for (const scope of Array.from(document.querySelectorAll(rootSel as string))) {
        const els = [scope, ...Array.from(scope.querySelectorAll<HTMLElement>(sel))].filter((el) => el.matches(sel));
        for (const el of els as HTMLElement[]) {
          if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
          if ((el as HTMLInputElement).type === 'hidden') continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 2 || r.height <= 2) continue;
          if (Math.round(r.height) < (min as number) || Math.round(r.width) < (min as number)) {
            const name = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
            out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
      }
      return out;
    },
    [TAP_MIN, root] as const,
  );
}

/** Clickable things under `root` that don't show the hand cursor. */
async function notPointer(p: Page, root: string): Promise<string[]> {
  return p.evaluate((rootSel) => {
    const sel = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="option"], [role="combobox"]';
    const bad: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      const els = [scope, ...Array.from(scope.querySelectorAll<HTMLElement>(sel))].filter((el) => el.matches(sel));
      for (const el of els as HTMLElement[]) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
        const cursor = getComputedStyle(el).cursor;
        if (cursor !== 'pointer') bad.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}": ${cursor}`);
      }
    }
    return bad;
  }, root);
}

async function pickRange(p: Page, label: string, days: number) {
  await p.getByRole('tab', { name: label, exact: true }).click();
  await p.waitForURL(new RegExp(`range=${days}`));
}

/** The tile's rows as "source=leads/won", in the tile's order. */
async function tileRows(p: Page): Promise<string[]> {
  return p
    .getByTestId('leads-by-source')
    .locator('[data-testid^="leads-by-source-"]')
    .evaluateAll((rows) =>
      rows.map((r) => {
        const cells = Array.from(r.querySelectorAll('[role="cell"]')).map((c) => (c.textContent ?? '').trim());
        return `${r.getAttribute('data-testid')!.replace('leads-by-source-', '')}=${cells[2]}/${cells[3]}`;
      }),
    );
}

/** "source=n" per source from a board's chips, sorted by source. */
function perSource(chips: string[]): string[] {
  const n = new Map<string, number>();
  for (const c of chips) {
    const s = c.slice(c.lastIndexOf('=') + 1);
    n.set(s, (n.get(s) ?? 0) + 1);
  }
  return [...n.entries()].map(([s, k]) => `${s}=${k}`).sort();
}
const leadsOnly = (rows: string[]) => rows.map((r) => r.replace(/\/.*$/, '')).sort();

async function contactByPhone(digits: string) {
  const r = await sql.query(
    `SELECT id, name, email, lead_source, lead_source_detail FROM contacts
      WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') = $2`,
    [acct(), digits],
  );
  return r.rows[0] as { id: string; name: string; email: string | null; lead_source: string; lead_source_detail: Record<string, unknown> } | undefined;
}

async function dealsOf(contactId: string) {
  const r = await sql.query(
    `SELECT d.id, d.status, d.lead_source, d.lead_source_detail FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
      WHERE d.contact_id = $1 AND p.is_enquiries ORDER BY d.created_at`,
    [contactId],
  );
  return r.rows as { id: string; status: string; lead_source: string; lead_source_detail: Record<string, unknown> }[];
}

/** Moves an Opportunity card to Lost (or Won), closed `daysAgo` days ago, opened two days before that. */
async function closeCard(dealId: string, key: 'lost' | 'won', daysAgo: number) {
  await sql.query(
    `UPDATE deals d SET stage_id = s.id, status = $2
       FROM pipeline_stages s WHERE d.id = $1 AND s.pipeline_id = d.pipeline_id AND s.stage_key = $2`,
    [dealId, key],
  );
  await sql.query(
    `UPDATE deals SET closed_at = now() - make_interval(days => $2::int),
                      created_at = now() - make_interval(days => $2::int + 2) WHERE id = $1`,
    [dealId, daysAgo],
  );
}

/** A signed WhatsApp Cloud API message, with an ad referral when `ad` is given. */
async function waMessage(from: string, name: string, text: string, ad?: { id: string; headline: string }) {
  const message: Record<string, unknown> = {
    from,
    id: `wamid.${randomUUID()}`,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: 'text',
    text: { body: text },
  };
  if (ad) {
    message.referral = {
      source_url: `https://fb.me/${ad.id}`,
      source_id: ad.id,
      source_type: 'ad',
      headline: ad.headline,
      body: 'Message us to start.',
      media_type: 'image',
      ctwa_clid: `clid-${ad.id}`,
    };
  }
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba-qa', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550002222', phone_number_id: PNID },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [message],
    } }] }],
  });
  const sig = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  const res = await fetch(new URL('/api/whatsapp/webhook', app()), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
    body,
  });
  return res.status;
}

/**
 * A form post from Node. `ip` puts the post in its own per-visitor bucket
 * (X-Forwarded-For, whose last entry the hosting appends; round 2: the
 * endpoint no longer trusts X-Real-IP, which a script can set).
 */
async function postForm(key: string, fields: Record<string, string>, opts: { origin?: string | null; ip?: string; realIp?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (opts.origin !== null) headers.origin = opts.origin ?? siteOrigin;
  if (opts.ip) headers['x-forwarded-for'] = opts.ip;
  if (opts.realIp) headers['x-real-ip'] = opts.realIp;
  return fetch(new URL(`/api/forms/${key}`, app()), { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}

async function api(method: string, body: unknown) {
  const res = await fetch(new URL('/api/v1/contacts', app()), {
    method,
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

const srcOf = (b: Record<string, unknown> | null) => ((b?.data ?? b) as Record<string, unknown> | null)?.lead_source;

/** Fills and sends the snippet form on a page (the coach's site or another). */
async function sendSnippet(v: Page, f: { name: string; phone: string; email?: string; message?: string }) {
  await v.getByPlaceholder('Your name').fill(f.name);
  await v.getByPlaceholder('WhatsApp number').fill(f.phone);
  if (f.email) await v.getByPlaceholder('Email').fill(f.email);
  if (f.message) await v.getByPlaceholder('Message').fill(f.message);
  await v.getByRole('button', { name: 'Send' }).click();
}

function sitePage(body: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fit with Uma</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:32px auto;padding:0 16px;color:#111}
.pushup-form{display:grid;gap:10px}.pushup-form input,.pushup-form textarea{padding:10px;border:1px solid #bbb;border-radius:8px;font:inherit}
.pushup-form button{padding:12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer}</style></head>
<body><h1>Personal training in Delhi</h1>${body}</body></html>`;
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [acct(), r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = acct();
  }
  const owner = people.owner.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct()]);
  await sql.query(`SELECT ensure_enquiries_pipeline($1)`, [acct()]);
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [owner, acct(), PNID, encrypt('e2e-token-meta-will-refuse')],
  );

  const contact = async (phone: string, name: string, source: string, detail: Record<string, unknown> = {}) =>
    (
      await sql.query(
        `INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
        [owner, acct(), phone, name, source, JSON.stringify(detail)],
      )
    ).rows[0].id as string;
  const chat = async (contactId: string, agent: string | null) =>
    (
      await sql.query(
        `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
        [owner, acct(), contactId, agent],
      )
    ).rows[0].id as string;
  const enquiry = async (contactId: string, chatId: string | null, source: string, detail: Record<string, unknown>) =>
    (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3,$4,$5::jsonb) AS id`, [acct(), contactId, chatId, source, JSON.stringify(detail)]))
      .rows[0].id as string;

  kabir = await contact('+919822700010', 'Kabir Rao', 'manual');
  // Lina: a referral from Kabir, her chat is the agent's; her card is won (became a client).
  const lina = await contact('+919822700011', 'Lina Das', 'referral', { referred_by_contact_id: kabir, note: 'Gym buddy' });
  ids.lina = lina;
  ids.linaDeal = await enquiry(lina, await chat(lina, people.agent.id), 'referral', { referred_by_contact_id: kabir, note: 'Gym buddy' });
  await closeCard(ids.linaDeal, 'won', 1);
  // Zoe: Other with a note; her card opened 60 days ago (in 90 days, not in 30).
  const zoe = await contact('+919822700012', 'Zoe Fernandes', 'other', { note: 'Yoga studio flyer' });
  ids.zoeDeal = await enquiry(zoe, await chat(zoe, null), 'other', { note: 'Yoga studio flyer' });
  await sql.query(`UPDATE deals SET created_at = now() - interval '60 days' WHERE id = $1`, [ids.zoeDeal]);
  // Noor: referred by someone whose contact was then deleted.
  const temp = await contact('+919822700013', 'Temp Person', 'manual');
  const noor = await contact('+919822700014', 'Noor Ahmed', 'referral', { referred_by_contact_id: temp });
  ids.noorDeal = await enquiry(noor, await chat(noor, null), 'referral', { referred_by_contact_id: temp });
  await sql.query(`DELETE FROM contacts WHERE id = $1`, [temp]);

  // A custom board for cards added by hand.
  ptBoard = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Personal training', now() + interval '1 second') RETURNING id`, [owner, acct()])
  ).rows[0].id as string;
  for (const [i, name] of ['Trial booked', 'Package sold', 'Done'].entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [ptBoard, name, i]);
  }

  // A VIP tag (for the Contacts filter with tags), given later.
  ids.vip = (await sql.query(`INSERT INTO tags (user_id, account_id, name, color) VALUES ($1,$2,'VIP','#f59e0b') RETURNING id`, [owner, acct()])).rows[0].id as string;

  // An API key (Settings › API keys would show it once).
  const key = generateApiKey();
  apiKey = key.plaintext;
  await sql.query(
    `INSERT INTO api_keys (account_id, created_by, name, key_prefix, key_hash, scopes) VALUES ($1,$2,'QA lead source',$3,$4,$5)`,
    [acct(), owner, key.prefix, key.hash, ['contacts:read', 'contacts:write']],
  );

  site = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(sitePage((req.url ?? '').startsWith('/old') ? oldSnippet : snippet));
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  siteOrigin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  evil = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(sitePage(snippet));
  });
  await new Promise<void>((r) => evil.listen(0, '127.0.0.1', r));
  evilOrigin = `http://127.0.0.1:${(evil.address() as AddressInfo).port}`;

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => site?.close(r));
  await new Promise((r) => evil?.close(r));
  await sql.end();
});

describe('the admin sets up the website form', () => {
  it('admin sees the form, a bad site entry is refused, the coach site is saved', async () => {
    const p = await newPage(people.admin, { clipboard: true });
    await p.goto(`${app()}/settings?tab=deals`);
    const card = p.getByTestId('website-form-card');
    await card.waitFor({ timeout: 20_000 });
    const pre = p.getByTestId('website-form-snippet');
    await expect.poll(async () => (await pre.textContent()) ?? '', { timeout: 15_000 }).toMatch(/\/api\/forms\/wf_[0-9a-f]{32}/);
    snippet = (await pre.textContent()) ?? '';
    formKey = snippet.match(/wf_[0-9a-f]{32}/)![0];
    // Round 2: an empty list accepts nothing (no Origin, or any site),
    // and Settings says the form is off until a site is added.
    await expect(p.getByTestId('website-form-off').innerText()).resolves.toContain('The form is off until you add your website below');
    const closed = await postForm(formKey, { name: 'No origin yet', phone: '9822700090' }, { origin: null, ip: '10.0.0.1' });
    expect(closed.status).toBe(403);
    const closedSite = await postForm(formKey, { name: 'Site too early', phone: '9822700091' }, { ip: '10.0.0.2' });
    expect(closedSite.status).toBe(403);
    expect(await contactByPhone('919822700090')).toBeUndefined();
    expect(await contactByPhone('919822700091')).toBeUndefined();
    await card.scrollIntoViewIfNeeded();
    await snap(p, 'admin', 'website-form-off', 'Admin: no website listed yet, "The form is off until you add your website below"');

    await p.getByTestId('website-form-origins').fill('not a site');
    await card.getByText('Not a website address: not', { exact: false }).waitFor({ timeout: 10_000 });
    await expect(p.getByTestId('website-form-save').isDisabled()).resolves.toBe(true);
    await card.scrollIntoViewIfNeeded();
    await snap(p, 'admin', 'website-form-bad-site', 'Admin: "not a site" in Allowed websites is refused and Save is off');
    await p.getByTestId('website-form-origins').fill(`${siteOrigin}/\n${siteOrigin}`);
    await p.getByTestId('website-form-save').click();
    await expect
      .poll(async () => (await sql.query(`SELECT allowed_origins FROM website_forms WHERE account_id = $1`, [acct()])).rows[0].allowed_origins, { timeout: 15_000 })
      .toEqual([siteOrigin]);
    expect(await notPointer(p, '[data-testid="website-form-card"]')).toEqual([]);
    await expect.poll(() => p.getByTestId('website-form-off').count(), { timeout: 10_000 }).toBe(0);
    await snap(p, 'admin', 'website-form-saved', 'Admin: the coach site saved as the one allowed website (duplicate and trailing slash folded)');
    check(`Admin sees Settings › Website form and its code (key ${formKey.slice(0, 7)}…); with the list empty the card says the form is off and a post with no Origin, or from the coach's own site, gets 403 (no contact); "not a site" shows "Not a website address" and Save is off; "${siteOrigin}/" plus "${siteOrigin}" save as one entry [${siteOrigin}]`);
    await p.context().close();
  });
});

describe('returning people keep their first source; each new card has its own', () => {
  it('Tara: Meta ad first, a plain WhatsApp message later', async () => {
    expect(await waMessage(TARA.wa, TARA.name, 'Hi, saw the monsoon ad', { id: '120200000001', headline: TARA.ad })).toBe(200);
    await expect.poll(async () => (await contactByPhone(TARA.wa))?.lead_source, { timeout: 20_000 }).toBe('meta_ad');
    const c = (await contactByPhone(TARA.wa))!;
    ids.tara = c.id;
    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 15_000 }).toBe(1);
    ids.taraFirst = (await dealsOf(c.id))[0].id;
    await sql.query(`UPDATE conversations SET assigned_agent_id = $1 WHERE contact_id = $2`, [people.agent.id, c.id]);
    await closeCard(ids.taraFirst, 'lost', 10);

    expect(await waMessage(TARA.wa, TARA.name, 'Hello again, is there a December batch?')).toBe(200);
    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 20_000 }).toBe(2);
    const [first, second] = await dealsOf(c.id);
    expect(first).toMatchObject({ status: 'lost', lead_source: 'meta_ad' });
    expect(second).toMatchObject({ status: 'open', lead_source: 'whatsapp' });
    ids.taraSecond = second.id;
    const after = (await contactByPhone(TARA.wa))!;
    expect(after.lead_source).toBe('meta_ad');
    expect(after.lead_source_detail).toMatchObject({ ad_id: '120200000001', ad_name: TARA.ad });

    // Another ad message while the new card is open: no third card, contact unchanged.
    expect(await waMessage(TARA.wa, TARA.name, 'Saw another ad', { id: '120200000099', headline: 'Some other ad' })).toBe(200);
    await new Promise((r) => setTimeout(r, 2500));
    expect((await dealsOf(c.id)).length).toBe(2);
    expect((await contactByPhone(TARA.wa))!.lead_source_detail).toMatchObject({ ad_name: TARA.ad });

    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await oppBoard(p).locator(`[data-card-id="${ids.taraSecond}"]`).waitFor({ timeout: 20_000 });
    await expect.poll(async () => (await chipsOn(p, 'opportunity-board')).filter((s) => s.startsWith(TARA.name)), { timeout: 15_000 }).toEqual([
      `${TARA.name}=meta_ad`,
      `${TARA.name}=whatsapp`,
    ]);
    await snap(p, 'owner', 'tara-two-cards', 'Tara Shah: lost card from the Meta ad, new card WhatsApp');
    await openContact(p, TARA.name);
    await expect.poll(() => sheet(p).getByTestId('lead-source-field').innerText()).toMatch(new RegExp(`Meta ad[\\s\\S]*Ad: ${TARA.ad}`));
    await snap(p, 'owner', 'tara-contact', `Tara's contact still Meta ad, "Ad: ${TARA.ad}"`);
    check(`Returning person (WhatsApp): Tara Shah came from the ad "${TARA.ad}"; her card was lost 10 days ago; a plain WhatsApp message opened a new card with source WhatsApp while her contact stayed Meta ad with the ad's id and headline; a further ad message while that card is open made no third card and changed nothing on the contact`);
    await p.context().close();
  });

  it('Omar: Meta ad first, the website form later', async () => {
    expect(await waMessage(OMAR.wa, OMAR.name, 'Hi from the ad', { id: '120200000002', headline: OMAR.ad })).toBe(200);
    await expect.poll(async () => (await contactByPhone(OMAR.wa))?.lead_source, { timeout: 20_000 }).toBe('meta_ad');
    const c = (await contactByPhone(OMAR.wa))!;
    ids.omar = c.id;
    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 15_000 }).toBe(1);
    await closeCard((await dealsOf(c.id))[0].id, 'lost', 10);

    const v = await newPage(null, { scheme: 'light' });
    await v.goto(`${siteOrigin}/pt?${new URLSearchParams(UTM).toString()}`);
    await sendSnippet(v, { name: 'Omar K (form)', phone: '+91 98227 00002', email: 'omar.k@example.com', message: 'Do you train at home?' });
    await v.getByText("Thanks! We'll message you on WhatsApp soon.").waitFor({ timeout: 15_000 });
    await v.context().close();

    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 15_000 }).toBe(2);
    const fresh = (await dealsOf(c.id))[1];
    expect(fresh.lead_source).toBe('website');
    expect(fresh.lead_source_detail).toMatchObject(UTM);
    ids.omarWeb = fresh.id;
    const after = (await contactByPhone(OMAR.wa))!;
    expect(after.lead_source).toBe('meta_ad');
    expect(after.lead_source_detail).toMatchObject({ ad_name: OMAR.ad });
    expect(after.lead_source_detail).not.toHaveProperty('utm_source');
    expect(after.name).toBe(OMAR.name);
    // Round 2: anyone can type anyone's number into a form, so a known
    // person's contact is left as it is (no email, name unchanged).
    // Round 3: the message is always a marked note on the person (it
    // shows in every card's Activity), not the card's own notes.
    expect(after.email).toBeNull();
    const cardNotes = (await sql.query(`SELECT notes FROM deals WHERE id = $1`, [fresh.id])).rows[0].notes as string | null;
    expect(cardNotes).toBeNull();
    expect((await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1`, [c.id])).rows.map((r) => r.note_text)).toEqual(['From the website form:\nDo you train at home?']);

    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await openCardById(p, ids.omarWeb);
    await expect.poll(() => p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText()).toMatch(/Website[\s\S]*pt-delhi/);
    await snap(p, 'owner', 'omar-website-card', "Omar Khan's new card: Website with the page and campaign (his contact stays Meta ad)");
    check(`Returning person (website form): Omar Khan (Meta ad "${OMAR.ad}", card lost 10 days ago) sent the website form: a new card with source Website and utm_source=google, utm_medium=cpc, utm_campaign=pt-delhi; the contact stays Meta ad with the ad and gets no utm tags; his name stays "${OMAR.name}" (the form's "Omar K (form)" doesn't rename him); his contact gets no email from the form (anyone can type his number), and the message is kept as a note marked "From the website form:" (round 3)`);
    await p.context().close();
  });

  it('Wen: the website form first, a Meta ad message later', async () => {
    const v = await newPage(null);
    await v.goto(`${siteOrigin}/`);
    await sendSnippet(v, { name: WEN.name, phone: WEN.phone });
    await v.getByText("Thanks! We'll message you on WhatsApp soon.").waitFor({ timeout: 15_000 });
    await v.context().close();
    await expect.poll(async () => (await contactByPhone(WEN.wa))?.lead_source, { timeout: 15_000 }).toBe('website');
    const c = (await contactByPhone(WEN.wa))!;
    ids.wen = c.id;
    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 15_000 }).toBe(1);
    await closeCard((await dealsOf(c.id))[0].id, 'lost', 10);

    expect(await waMessage(WEN.wa, WEN.name, 'Saw your posture ad', { id: '120200000003', headline: WEN.ad })).toBe(200);
    await expect.poll(async () => (await dealsOf(c.id)).length, { timeout: 20_000 }).toBe(2);
    const fresh = (await dealsOf(c.id))[1];
    expect(fresh).toMatchObject({ lead_source: 'meta_ad' });
    expect(fresh.lead_source_detail).toMatchObject({ ad_name: WEN.ad });
    const after = (await contactByPhone(WEN.wa))!;
    expect(after.lead_source).toBe('website');
    expect(after.lead_source_detail).not.toHaveProperty('ad_name');
    check(`Returning person (ad after the form): Wen Li came from the website form (98227 00003 typed without a code, saved as +91…); after her card was lost an ad message ("${WEN.ad}") opened a new Meta ad card with the ad's headline, and her contact stayed Website with no ad detail`);
  });
});

describe('the website form under abuse', () => {
  it('a site not on the list: the snippet shows its error and nothing is saved', async () => {
    const v = await newPage(null);
    await v.goto(`${evilOrigin}/`);
    await sendSnippet(v, { name: 'Copied Form', phone: '98227 00050' });
    await v.getByText('Something went wrong. Please try again.').waitFor({ timeout: 15_000 });
    await snap(v, 'visitor', 'other-site-refused', 'The same code on a site not in the list: "Something went wrong. Please try again."');
    await v.context().close();
    expect(await contactByPhone('919822700050')).toBeUndefined();
    check(`The form code pasted on another site (${evilOrigin}) shows "Something went wrong. Please try again." and saves nothing`);
  });

  it('server-side checks: no Origin, size, phone, email, unknown key, JSON', async () => {
    const results: Record<string, string> = {};
    const noOrigin = await postForm(formKey, { name: 'No Origin', phone: '9822700051' }, { origin: null, ip: '10.0.1.1' });
    results.noOrigin = String(noOrigin.status);
    expect(noOrigin.status).toBe(403);
    const elsewhere = await postForm(formKey, { name: 'Elsewhere', phone: '9822700052' }, { origin: 'https://copycat.example', ip: '10.0.1.2' });
    expect(elsewhere.status).toBe(403);
    expect(elsewhere.headers.get('access-control-allow-origin')).toBeNull();
    // Declared too large.
    const big = await postForm(formKey, { name: 'Big', phone: '9822700053', message: 'x'.repeat(20_000) }, { ip: '10.0.1.3' });
    results.declaredOversize = String(big.status);
    expect(big.status).toBe(413);
    expect(await contactByPhone('919822700053')).toBeUndefined();
    // No phone, junk phone, too short, bad email.
    const noPhone = await postForm(formKey, { name: 'No phone' }, { ip: '10.0.1.4' });
    expect(noPhone.status).toBe(400);
    expect(await noPhone.json()).toMatchObject({ fields: ['phone'] });
    for (const [i, junk] of ['call me maybe', '12', '+', '<script>1</script>', '+00 000'].entries()) {
      const r = await postForm(formKey, { name: 'Junk', phone: junk }, { ip: `10.0.2.${i}` });
      results[`phone "${junk}"`] = String(r.status);
      expect(r.status, `phone "${junk}"`).toBe(400);
    }
    const badEmail = await postForm(formKey, { name: 'Bad email', phone: '9822700054', email: 'not-an-email' }, { ip: '10.0.1.5' });
    expect(badEmail.status).toBe(400);
    expect(await badEmail.json()).toMatchObject({ fields: ['email'] });
    expect(await contactByPhone('919822700054')).toBeUndefined();
    const unknown = await postForm(`wf_${'0'.repeat(32)}`, { phone: '9822700055' }, { ip: '10.0.1.6' });
    expect(unknown.status).toBe(404);
    const malformed = await postForm('not-a-key', { phone: '9822700055' }, { ip: '10.0.1.7' });
    expect(malformed.status).toBe(404);
    // JSON (a coach's own form) works from the allowed site, and the preflight answers.
    const pre = await fetch(new URL(`/api/forms/${formKey}`, app()), { method: 'OPTIONS', headers: { origin: siteOrigin, 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    const json = await fetch(new URL(`/api/forms/${formKey}`, app()), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: siteOrigin, 'x-forwarded-for': '10.0.1.8' },
      body: JSON.stringify({ name: 'Json Person', phone: '+91 98227 00056', utm_source: 'newsletter' }),
    });
    expect(json.status).toBe(200);
    expect(json.headers.get('access-control-allow-origin')).toBe(siteOrigin);
    const j = await contactByPhone('919822700056');
    expect(j).toMatchObject({ lead_source: 'website', lead_source_detail: { utm_source: 'newsletter' } });
    note(`Form endpoint answers: ${JSON.stringify(results)}`);
    check('Form endpoint with the list set: no Origin → 403; another origin → 403 with no CORS header; a body declared over 16 KB → 413; no phone → 400 {fields:[phone]}; phones "call me maybe", "12", "+", "<script>1</script>", "+00 000" → 400; a bad email → 400 {fields:[email]}; an unknown or malformed key → 404; none of them saves a contact. A JSON post from the allowed site (after a 204 preflight) works and keeps utm_source');
  });

  it('a chunked body with no Content-Length is held to the 16 KB cap', async () => {
    // Round 2: the cap counts the bytes as they arrive, so a chunked post
    // (no Content-Length) is refused like a declared one.
    const body = new URLSearchParams({ name: 'Chunked', phone: '9822700057', message: 'y'.repeat(200_000) }).toString();
    const res = await fetch(new URL(`/api/forms/${formKey}`, app()), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: siteOrigin, 'x-forwarded-for': '10.0.3.1' },
      body: Readable.toWeb(Readable.from([Buffer.from(body)])) as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit);
    const saved = await contactByPhone('919822700057');
    note(`Chunked 200 KB post with no Content-Length: HTTP ${res.status}; contact saved: ${saved ? 'yes' : 'no'}`);
    if (res.status === 200) {
      findings.push('LOW: /api/forms/[key] checks size by the Content-Length header only; a chunked 200 KB post (no Content-Length) is read in full and accepted (HTTP 200, contact saved; the message is cut to 2,000 characters). The host\'s own body cap is then the only limit.');
    }
    expect(res.status).toBe(413);
    expect(saved).toBeUndefined();
    check(`A chunked 200 KB form post with no Content-Length: HTTP ${res.status} (contact saved: ${saved ? 'yes' : 'no'})`);
  });

  it('a chunked oversize post (phone first, then a long message) is refused (413) and saves nothing', async () => {
    // The endpoint caps what it reads, not only what the client declares.
    const res = await fetch(new URL(`/api/forms/${formKey}`, app()), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: siteOrigin, 'x-forwarded-for': '10.0.3.2' },
      body: Readable.toWeb(Readable.from([Buffer.from(`phone=9822700058&message=${'z'.repeat(200_000)}`)])) as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(await contactByPhone('919822700058')).toBeUndefined();
  });

  it('script tags in the name, message and utm tags show as text in the CRM', async () => {
    const v = await newPage(null);
    await v.goto(`${siteOrigin}/xss?utm_campaign=${encodeURIComponent(MALLORY_UTM)}`);
    await sendSnippet(v, { name: MALLORY_NAME, phone: '98227 00060', message: MALLORY_MSG });
    await v.getByText("Thanks! We'll message you on WhatsApp soon.").waitFor({ timeout: 15_000 });
    await v.context().close();
    await expect.poll(async () => (await contactByPhone('919822700060'))?.name, { timeout: 15_000 }).toBe(MALLORY_NAME.replace(/\s+/g, ' ').trim());
    const c = (await contactByPhone('919822700060'))!;
    const deal = (await dealsOf(c.id))[0];
    ids.mallory = c.id;

    const p = await newPage(people.owner);
    const xss = () => p.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null);
    await p.goto(`${app()}/boards`);
    const card = oppBoard(p).locator(`[data-card-id="${deal.id}"]`);
    await card.waitFor({ timeout: 20_000 });
    await expect(card.innerText()).resolves.toContain('<img src=x onerror=');
    expect(await card.locator('img, script').count()).toBe(0);
    await openCardById(p, deal.id);
    const field = p.getByTestId('enquiry-detail').getByTestId('lead-source-field');
    await expect.poll(() => field.innerText()).toContain('<script>window.__xss=4</script>camp');
    await snap(p, 'owner', 'xss-card', "A form sent with script tags: the card shows the name and campaign as plain text");
    await p.getByTestId('enquiry-tab-activity').click();
    await activityLines(p).first().waitFor({ timeout: 15_000 });
    const lines = await lineTexts(p);
    expect(lines.join(' | ')).toMatch(/created the card from the website form/);
    expect(await p.getByTestId('card-activity').locator('img, script').count()).toBe(0);
    expect(await xss()).toBeNull();

    await p.goto(`${app()}/contacts`);
    const row = contactsTable(p).locator('tr', { hasText: 'Mallory' });
    await row.waitFor({ timeout: 20_000 });
    await expect(row.innerText()).resolves.toContain('<script>window.__xss=2</script>');
    await row.getByText('Mallory', { exact: false }).first().click();
    await sheet(p).getByTestId('lead-source-field').waitFor({ timeout: 15_000 });
    await sheet(p).getByRole('tab', { name: 'Notes' }).click();
    await expect.poll(() => sheet(p).innerText(), { timeout: 15_000 }).toContain('<b>bold?</b><script>window.__xss=3</script> hi');
    expect(await sheet(p).locator('b, script').count()).toBe(0);
    await snap(p, 'owner', 'xss-contact', 'The same person in Contacts: name and the note show the tags as text');
    expect(await xss()).toBeNull();
    check('Script and image tags sent in the form\'s name, message and utm_campaign are stored as typed and shown as plain text on the Opportunity card, its lead source line, its Activity, the Contacts row and the contact\'s note; no <img>/<script>/<b> element is made and window.__xss stays unset');
    await p.context().close();
  });

  it('a new form code stops the old snippet at once; the allowed site is kept', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/settings?tab=deals`);
    const card = p.getByTestId('website-form-card');
    await card.waitFor({ timeout: 20_000 });
    await expect.poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '').toContain(formKey);
    await card.getByRole('button', { name: 'Make a new form code' }).click();
    await card.getByText('The current code stops working at once.', { exact: false }).waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'rotate-confirm', 'Make a new form code: the warning and Make new code');
    await card.getByRole('button', { name: 'Make new code' }).click();
    await expect.poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', { timeout: 15_000 }).not.toContain(formKey);
    oldSnippet = snippet;
    const oldKey = formKey;
    snippet = (await p.getByTestId('website-form-snippet').textContent()) ?? '';
    formKey = snippet.match(/wf_[0-9a-f]{32}/)![0];
    expect(formKey).not.toBe(oldKey);
    await expect(p.getByTestId('website-form-origins').inputValue()).resolves.toBe(siteOrigin);
    await snap(p, 'owner', 'rotate-done', 'New form code made: the code changes, the allowed website stays');
    await p.context().close();

    expect((await postForm(oldKey, { name: 'Old', phone: '9822700061' }, { ip: '10.0.4.1' })).status).toBe(404);
    const v = await newPage(null);
    await v.goto(`${siteOrigin}/old`);
    await sendSnippet(v, { name: 'Old Snippet', phone: '98227 00062' });
    await v.getByText('Something went wrong. Please try again.').waitFor({ timeout: 15_000 });
    await snap(v, 'visitor', 'old-snippet-fails', 'The coach site still on the old code: "Something went wrong"');
    await v.goto(`${siteOrigin}/new`);
    await sendSnippet(v, { name: 'New Snippet', phone: '98227 00063' });
    await v.getByText("Thanks! We'll message you on WhatsApp soon.").waitFor({ timeout: 15_000 });
    await v.context().close();
    expect(await contactByPhone('919822700062')).toBeUndefined();
    await expect.poll(async () => (await contactByPhone('919822700063'))?.lead_source, { timeout: 15_000 }).toBe('website');
    check('Make a new form code (owner): a warning first; then the code changes, the allowed website list stays; the old key answers 404 and the site still on the old code shows "Something went wrong" (nothing saved); the new code works');
  });

  it('rate limits: per visitor and per form (thresholds)', async () => {
    // Junk phones, so nothing is saved; the limits run before the form is read.
    const statuses: number[] = [];
    let retryAfter: string | null = null;
    for (let i = 0; i < 12; i++) {
      // Public (documentation) addresses: round 3 holds no private or
      // loopback address to the per-visitor limit.
      const r = await postForm(formKey, { phone: 'x' }, { ip: '198.51.100.9' });
      statuses.push(r.status);
      if (r.status === 429 && !retryAfter) retryAfter = r.headers.get('retry-after');
    }
    const perVisitor = statuses.indexOf(429);
    note(`Same visitor, 12 posts in a row: ${statuses.join(', ')} (Retry-After ${retryAfter ?? 'none'})`);
    expect(perVisitor).toBe(10);
    // Round 2: X-Real-IP is no longer trusted (a script can set it), so
    // the same visitor with a made-up X-Real-IP is still limited...
    const spoofed = await postForm(formKey, { phone: 'x' }, { ip: '198.51.100.9', realIp: '198.51.100.11' });
    note(`Same visitor with a made-up x-real-ip right after: HTTP ${spoofed.status}`);
    expect(spoofed.status).toBe(429);
    // ...while another address (as the hosting appends it) is another visitor.
    const other = await postForm(formKey, { phone: 'x' }, { ip: '198.51.100.10' });
    note(`Another visitor address right after: HTTP ${other.status}`);
    expect(other.status).not.toBe(429);
    // The per-form cap across visitors.
    let total = 12 + 2;
    let capAt = -1;
    for (let i = 0; i < 80 && capAt < 0; i++) {
      const r = await postForm(formKey, { phone: 'x' }, { ip: `10.8.${Math.floor(i / 200)}.${i % 200}` });
      total += 1;
      if (r.status === 429) capAt = total;
    }
    note(`Per form, many visitors: first 429 on post #${capAt} of this form's posts in the minute (this test sent ${total}; earlier tests also used this key: 2 posts)`);
    expect(capAt).toBeGreaterThan(0);
    check(`Rate limits: the same visitor gets 429 on the 11th post within a minute (Retry-After ${retryAfter ?? 'none'}), also with a made-up X-Real-IP (HTTP ${spoofed.status}); another visitor address is its own bucket (HTTP ${other.status}); across visitors the form gets its first 429 at post #${capAt} in the minute (limit 60)`);
  });
});

describe('sources set by hand, by import and by the API', () => {
  it('Contacts › Add Contact gives "Added by hand"', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts`);
    await contactsTable(p).getByText('Kabir Rao').waitFor({ timeout: 20_000 });
    await settle(p);
    await p.getByRole('button', { name: 'Add Contact' }).first().click();
    const form = p.getByRole('dialog').filter({ hasText: 'Add Contact' });
    await form.waitFor({ timeout: 10_000 });
    await form.getByPlaceholder('Jane Doe').fill('Hari Manual');
    await form.getByPlaceholder('+1234567890').fill('+919822700070');
    await form.getByPlaceholder('+1234567890').blur();
    await p.waitForTimeout(800);
    await snap(p, 'owner', 'add-contact-form', 'Add Contact: Hari Manual, +919822700070');
    await form.getByRole('button', { name: 'Create', exact: true }).click();
    const saved = await expect
      .poll(async () => (await contactByPhone('919822700070'))?.lead_source, { timeout: 10_000 })
      .toBe('manual')
      .then(() => true, () => false);
    if (!saved) {
      const toasts = await p.locator('[data-sonner-toast]').allInnerTexts();
      note(`Add Contact did not save. Toasts: ${JSON.stringify(toasts)}`);
      await snap(p, 'owner', 'add-contact-not-saved', `Add Contact after Create: not saved; toasts ${JSON.stringify(toasts).slice(0, 80)}`);
    }
    expect(saved, 'Hari saved').toBe(true);
    await expect.poll(() => contactsTable(p).locator('tr', { hasText: 'Hari Manual' }).locator('[data-lead-source]').innerText(), { timeout: 15_000 }).toBe('Added by hand');
    check('Contacts › Add Contact made Hari Manual with source "Added by hand" (chip and database)');
    await p.context().close();
  });

  it('a CSV import gives "Imported" and skips a known person', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts`);
    await contactsTable(p).getByText('Kabir Rao').waitFor({ timeout: 20_000 });
    await settle(p);
    await p.getByRole('button', { name: 'Import', exact: true }).click();
    const modal = p.getByRole('dialog');
    await modal.locator('input[type="file"]').setInputFiles({
      name: 'clients.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('phone,name\n+919822700071,Isha Import\n+919822700072,Jai Import\n+919822700001,Tara Again\n'),
    });
    await modal.getByRole('button', { name: /^Import \d+ contact/ }).click();
    await modal.getByText('Import complete').waitFor({ timeout: 20_000 });
    await modal.getByRole('button', { name: 'Close' }).first().click();
    await expect.poll(async () => (await contactByPhone('919822700071'))?.lead_source, { timeout: 15_000 }).toBe('import');
    expect((await contactByPhone('919822700072'))?.lead_source).toBe('import');
    // Tara was already there: the import skips her and her source stays.
    expect((await contactByPhone(TARA.wa))?.lead_source).toBe('meta_ad');
    await p.reload();
    await expect.poll(() => contactsTable(p).locator('tr', { hasText: 'Isha Import' }).locator('[data-lead-source]').innerText(), { timeout: 20_000 }).toBe('Imported');
    await snap(p, 'owner', 'contacts-import', 'Contacts after the CSV import: Isha and Jai Imported');
    check('A CSV import of 3 rows made Isha and Jai "Imported" and skipped Tara (already a contact), whose source stays Meta ad');
    await p.context().close();
  });

  it('a card added by hand takes its contact\'s source; a card can be given its own (Other + note) before saving', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${ptBoard}`);
    await p.getByTestId('pipeline-add-deal').click();
    let s = sheet(p);
    await s.getByPlaceholder('Card title').fill('Hari 10-session pack');
    await s.getByPlaceholder('Search contacts by name or phone').fill('Hari');
    await s.locator('select').first().selectOption({ label: 'Hari Manual' });
    await expect.poll(() => s.getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toContain('Added by hand');
    await s.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect.poll(async () => (await sql.query(`SELECT lead_source FROM deals WHERE title = 'Hari 10-session pack'`)).rows[0]?.lead_source, { timeout: 15_000 }).toBe('manual');

    await p.getByTestId('pipeline-add-deal').click();
    s = sheet(p);
    await s.getByPlaceholder('Card title').fill('Isha trial');
    await s.getByPlaceholder('Search contacts by name or phone').fill('Isha');
    await s.locator('select').first().selectOption({ label: 'Isha Import' });
    await expect.poll(() => s.getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toContain('Imported');
    await s.getByRole('button', { name: 'Change lead source' }).click();
    const editor = p.getByTestId('lead-source-editor');
    await editor.getByRole('combobox', { name: 'Source' }).click();
    await p.getByRole('option', { name: 'Other', exact: true }).click();
    await editor.getByPlaceholder('Where did they hear about you?').fill('Instagram story');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => s.getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toMatch(/Other[\s\S]*Instagram story/);
    await snap(p, 'owner', 'card-form-other', 'New card for Isha (Imported): lead source set to Other, "Instagram story", before saving');
    await s.getByRole('button', { name: 'Add card', exact: true }).click();
    await expect
      .poll(async () => (await sql.query(`SELECT lead_source, lead_source_detail FROM deals WHERE title = 'Isha trial'`)).rows[0], { timeout: 15_000 })
      .toEqual({ lead_source: 'other', lead_source_detail: { note: 'Instagram story' } });
    expect((await contactByPhone('919822700071'))?.lead_source).toBe('import');
    await expect
      .poll(async () => (await chipsOn(p, 'pipeline-board')).map((c) => `${c.startsWith('Hari 10-session pack') ? 'Hari' : c.startsWith('Isha trial') ? 'Isha' : c}=${c.split('=').pop()}`), { timeout: 15_000 })
      .toEqual(['Hari=manual', 'Isha=other']);
    const isha = pipeBoard(p).locator('[data-card-id]', { hasText: 'Isha trial' }).locator('[data-lead-source]');
    await expect(isha.getAttribute('title')).resolves.toBe('Lead source: Other · Instagram story');
    await snap(p, 'owner', 'custom-board-hand-cards', 'Personal training: Hari\'s card Added by hand, Isha\'s card Other');
    check('Custom board › Add card for Hari (Added by hand) shows and saves "Added by hand" from the contact; a card for Isha (Imported) set to Other with the note "Instagram story" in the form saves other + note, while Isha\'s contact stays Imported; the chip tooltip reads "Lead source: Other · Instagram story"');
    await p.context().close();
  });

  it('public API: no lead_source → Other (round 2); a valid one kept; an unknown one refused; an existing contact keeps its source', async () => {
    const a = await api('POST', { phone: '+919822700080', name: 'Api Default' });
    expect(a.status).toBe(201);
    // Round 2 (DECISIONS.md): an API caller can be any tool, so no
    // lead_source means Other; a custom website form sends "website".
    expect(srcOf(a.body)).toBe('other');
    const w = await api('POST', { phone: '+919822700083', name: 'Api Website', lead_source: 'website' });
    expect(w.status).toBe(201);
    expect(srcOf(w.body)).toBe('website');
    const b = await api('POST', {
      phone: '+919822700081',
      name: 'Api Referral',
      lead_source: 'referral',
      lead_source_detail: { note: 'From a partner gym', utm_source: 'partner', junk: 'dropped', ad_name: 'x'.repeat(500) },
    });
    expect(b.status).toBe(201);
    const bc = (await contactByPhone('919822700081'))!;
    expect(bc.lead_source).toBe('referral');
    expect(bc.lead_source_detail).not.toHaveProperty('junk');
    expect(String(bc.lead_source_detail.ad_name).length).toBe(300);
    const bad = await api('POST', { phone: '+919822700082', lead_source: 'facebook' });
    expect(bad.status).toBe(400);
    expect(await contactByPhone('919822700082')).toBeUndefined();
    const again = await api('POST', { phone: `+${TARA.wa}`, lead_source: 'import' });
    expect([200, 201]).toContain(again.status);
    expect((await contactByPhone(TARA.wa))?.lead_source).toBe('meta_ad');
    note(`API answers: default ${a.status} ${srcOf(a.body)}; referral ${b.status}; "facebook" ${bad.status} ${JSON.stringify(bad.body)}; existing Tara ${again.status} ${srcOf(again.body)}`);
    check('Public API POST /api/v1/contacts: no lead_source → 201 with lead_source "other"; lead_source "website" → website; lead_source "referral" with detail → saved, unknown detail keys dropped, a 500-character ad_name cut to 300; "facebook" → 400 and no contact; posting Tara again with lead_source "import" leaves her Meta ad');
  });

  it('Referral shows who referred them (or "another contact" once deleted); Other shows its note', async () => {
    const p = await newPage(people.owner);
    await openContact(p, 'Lina Das');
    await expect.poll(() => sheet(p).getByTestId('lead-source-field').innerText(), { timeout: 15_000 }).toMatch(/Referral[\s\S]*Referred by Kabir Rao · Gym buddy/);
    await snap(p, 'owner', 'referral-contact', 'Lina Das: Referral, "Referred by Kabir Rao · Gym buddy"');
    await p.goto(`${app()}/boards`);
    await openCardById(p, ids.noorDeal);
    await expect.poll(() => p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText(), { timeout: 15_000 }).toMatch(/Referral[\s\S]*Referred by another contact/);
    await p.keyboard.press('Escape');
    await openCardById(p, ids.zoeDeal);
    await expect.poll(() => p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText(), { timeout: 15_000 }).toMatch(/Other[\s\S]*Yoga studio flyer/);
    await snap(p, 'owner', 'other-card', 'Zoe Fernandes\' card: Other, "Yoga studio flyer"');
    check('Lina Das (Referral) shows "Referred by Kabir Rao · Gym buddy"; Noor Ahmed, whose referrer contact was deleted, shows "Referred by another contact"; Zoe Fernandes (Other) shows her note "Yoga studio flyer"');
    await p.context().close();
  });
});

describe('filters', () => {
  it('Boards: ?source= survives a reload and the board tabs; empty state on a board with none', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?source=meta_ad`);
    await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
    const metaOnly = async () => (await chipsOn(p, 'opportunity-board')).every((c) => c.endsWith('=meta_ad'));
    await expect.poll(metaOnly, { timeout: 15_000 }).toBe(true);
    const before = await chipsOn(p, 'opportunity-board');
    await p.reload();
    await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 15_000 }).toEqual(before);
    await expect(p.getByTestId('lead-source-filter').innerText()).resolves.toContain('Lead source: Meta ad');
    await p.getByRole('tab', { name: /Personal training/ }).first().click();
    await p.waitForURL((u) => u.searchParams.get('board') === ptBoard && u.searchParams.get('source') === 'meta_ad', { timeout: 15_000 });
    await p.getByTestId('lead-source-filter-empty').waitFor({ timeout: 15_000 });
    await expect(p.getByTestId('lead-source-filter-empty').innerText()).resolves.toContain('No cards from Meta ad here.');
    await snap(p, 'owner', 'filter-empty-custom-board', 'Personal training with Meta ad kept from the Opportunity board: "No cards from Meta ad here."');
    await p.getByRole('tab', { name: /Opportunity/ }).first().click();
    await p.waitForURL((u) => !u.searchParams.has('board') && u.searchParams.get('source') === 'meta_ad', { timeout: 15_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 15_000 }).toEqual(before);
    await snap(p, 'owner', 'filter-meta-after-tabs', `Back on Opportunity, still Meta ad: ${before.length} cards`);
    check(`Boards: /boards?source=meta_ad shows only Meta ad cards (${before.join(', ')}); after a reload the same; switching to Personal training keeps ?source=meta_ad and shows "No cards from Meta ad here."; back to Opportunity still filtered`);
    await p.context().close();
  });

  it('Contacts: the source filter with search and with a tag', async () => {
    await sql.query(`INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1,$3),($2,$3)`, [ids.tara, ids.wen, ids.vip]);
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts`);
    await contactsTable(p).getByText('Kabir Rao').waitFor({ timeout: 20_000 });
    const rows = () =>
      contactsTable(p)
        .locator('tr')
        .evaluateAll((trs) =>
          trs
            .map((r) => r.querySelector('[data-lead-source]'))
            .filter((chip): chip is Element => !!chip)
            .map((chip) => `${(chip.parentElement?.firstElementChild?.textContent ?? '').trim()}=${chip.getAttribute('data-lead-source')}`)
            .sort(),
        );
    await pickFilter(p, 'Meta ad');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([`${OMAR.name}=meta_ad`, `${TARA.name}=meta_ad`]);
    await p.getByPlaceholder('Search by name, phone, or email...').fill('Tara');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([`${TARA.name}=meta_ad`]);
    await p.getByPlaceholder('Search by name, phone, or email...').fill('Wen');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([]);
    await snap(p, 'owner', 'contacts-filter-search-empty', 'Contacts: Meta ad + search "Wen" (a Website contact): no rows');
    await p.getByPlaceholder('Search by name, phone, or email...').fill('');
    await p.getByRole('button', { name: /Filter by tags/ }).click();
    await p.getByRole('checkbox', { name: 'Filter by VIP' }).click();
    await p.keyboard.press('Escape');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([`${TARA.name}=meta_ad`]);
    await pickFilter(p, 'Website');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([`${WEN.name}=website`]);
    await snap(p, 'owner', 'contacts-filter-tag-website', 'Contacts: tag VIP + Website: only Wen Li');
    check('Contacts: Meta ad → Omar Khan and Tara Shah; + search "Tara" → Tara; + search "Wen" → none (empty list); tag VIP (Tara, Wen) + Meta ad → Tara; tag VIP + Website → Wen Li');
    // Round 2: the filter is in the address like Boards, so a reload or a
    // link (the Dashboard tile, for an account with no Opportunity board)
    // opens Contacts filtered.
    await p.waitForURL((u) => u.searchParams.get('source') === 'website', { timeout: 10_000 });
    await p.goto(`${app()}/contacts?source=meta_ad`);
    await expect.poll(() => p.getByTestId('lead-source-filter').first().innerText(), { timeout: 20_000 }).toContain('Lead source: Meta ad');
    await expect.poll(rows, { timeout: 15_000 }).toEqual([`${OMAR.name}=meta_ad`, `${TARA.name}=meta_ad`]);
    await p.reload();
    await expect.poll(rows, { timeout: 20_000 }).toEqual([`${OMAR.name}=meta_ad`, `${TARA.name}=meta_ad`]);
    await snap(p, 'owner', 'contacts-source-from-url', 'Contacts opened at /contacts?source=meta_ad (and reloaded): filter on Meta ad, Omar and Tara');
    await pickFilter(p, 'All');
    await p.waitForURL((u) => !u.searchParams.has('source'), { timeout: 10_000 });
    check('Contacts ?source=: picking a source puts ?source= in the address; /contacts?source=meta_ad opens with the filter on Meta ad (Omar Khan, Tara Shah) and keeps it after a reload; All takes it out of the address');
    await p.context().close();
  });
});

describe('Dashboard "Leads by source" per role', () => {
  const tileVsBoard: Record<string, { tile: string[]; board: string[] }> = {};

  async function compare(who: Role) {
    const p = await newPage(people[who]);
    await p.goto(`${app()}/boards`);
    await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
    await settle(p);
    const board = perSource(await chipsOn(p, 'opportunity-board'));
    await p.goto(`${app()}/dashboard?range=90`);
    await p.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
    await expect.poll(async () => (await tileRows(p)).length, { timeout: 15_000 }).toBeGreaterThan(0);
    const tile = await tileRows(p);
    tileVsBoard[who] = { tile, board };
    note(`${who}: tile 90 days ${tile.join(', ')}; Opportunity board ${board.join(', ')}`);
    return { p, tile, board };
  }

  it('owner: 90 days matches the board; 30 days drops the 60-day-old card; 7 days drops the cards opened 12 days ago; a row opens the board filtered', async () => {
    const { p, tile, board } = await compare('owner');
    expect(leadsOnly(tile)).toEqual(board);
    expect(tile.find((r) => r.startsWith('referral='))).toMatch(/\/1$/);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'dashboard-90', 'Owner, 90 days: one row per source, matching the Opportunity board');
    await pickRange(p, '30 days', 30);
    const other90 = Number(tile.find((r) => r.startsWith('other='))!.split('=')[1].split('/')[0]);
    await expect
      .poll(async () => {
        const rows = await tileRows(p);
        return rows.length ? Number(rows.find((r) => r.startsWith('other='))?.split('=')[1].split('/')[0] ?? 0) : -1;
      }, { timeout: 15_000 })
      .toBe(other90 - 1);
    const thirty = await tileRows(p);
    await pickRange(p, '7 days', 7);
    await expect
      .poll(async () => {
        const rows = await tileRows(p);
        return rows.length ? rows.find((r) => r.startsWith('meta_ad=')) : thirty.find((r) => r.startsWith('meta_ad='));
      }, { timeout: 15_000 })
      .not.toBe(thirty.find((r) => r.startsWith('meta_ad=')));
    const seven = await tileRows(p);
    note(`owner: 30 days ${thirty.join(', ')}; 7 days ${seven.join(', ')}`);
    await pickRange(p, '90 days', 90);
    await p.getByTestId('leads-by-source-website').click();
    await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'website', { timeout: 15_000 });
    await expect.poll(async () => (await chipsOn(p, 'opportunity-board')).every((c) => c.endsWith('=website')), { timeout: 15_000 }).toBe(true);
    check(`Owner tile, 90 days: ${tile.join(', ')} = the Opportunity board per source (${board.join(', ')}); Lina's won referral counts under Became clients; 30 days: ${thirty.join(', ')} (Zoe's 60-day-old card drops out); 7 days: ${seven.join(', ')} (the three cards opened 12 days ago drop out); the Website row opens /boards?source=website`);
    await p.context().close();
  });

  it('agent: the tile counts only the cards the agent can see', async () => {
    const { p, tile, board } = await compare('agent');
    expect(leadsOnly(tile)).toEqual(board);
    expect(board).toEqual(['meta_ad=1', 'referral=1', 'whatsapp=1']);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'agent', 'dashboard-90', 'Agent, 90 days: only Tara\'s two cards and Lina\'s');
    check(`Agent tile, 90 days: ${tile.join(', ')}, the same as the agent's Opportunity board (Tara's Meta ad and WhatsApp cards, Lina's referral)`);
    await p.context().close();
  });

  it('viewer: the same numbers as the owner', async () => {
    const { p, tile } = await compare('viewer');
    expect(tile).toEqual(tileVsBoard.owner.tile);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'viewer', 'dashboard-90', 'Viewer, 90 days: the same as the owner');
    check(`Viewer tile, 90 days: ${tile.join(', ')}, identical to the owner's`);
    await p.context().close();
  });

  it('shimmer while it loads, no loading words', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await p.route('**/api/data**', async (route) => {
      if ((route.request().postData() ?? '').includes('dashboard_overview')) await new Promise((r) => setTimeout(r, 6000));
      await route.continue().catch(() => {});
    });
    await p.goto(`${app()}/dashboard?range=30`);
    const busy = p.locator('section[aria-busy="true"]', { hasText: 'Leads by source' });
    await busy.waitFor({ timeout: 15_000 });
    expect(await busy.locator('[data-slot="skeleton"], .animate-pulse').count()).toBeGreaterThan(3);
    expect(await p.locator('main').innerText()).not.toMatch(/loading|waking/i);
    await busy.scrollIntoViewIfNeeded();
    // The opening splash lifts about a second after the app is ready.
    await p.waitForTimeout(1800);
    expect(await p.locator('.pushup-splash').count()).toBe(0);
    expect(await busy.count()).toBe(1);
    await p.screenshot({ path: path.join(OUT, `${String((shot += 1)).padStart(2, '0')}-owner-dashboard-shimmer.png`) });
    shots.push(`| ${shot} | ${String(shot).padStart(2, '0')}-owner-dashboard-shimmer.png | /dashboard?range=30 | Owner, light: the tile's shimmer rows while the numbers load |`);
    await p.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
    check('While the Dashboard loads, "Leads by source" shows shimmer rows (aria-busy) and no loading or waking words');
    await p.context().close();
  });

  it('where the column headings sit (measured)', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=90`);
    await p.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
    const m = await measureHeadings(p);
    note(`Tile headings vs the first row's cells (laptop): ${JSON.stringify(m)}`);
    if (!m.aligned) {
      findings.push(`MEDIUM: Dashboard "Leads by source" column headings sit one column to the left of their numbers. The sr-only "Share of leads" heading is position:absolute, so it leaves the grid and every heading after it moves up a cell: "Leads" sits over the bars, "Became clients" over the lead counts, "Value won" over the clients count, and the value column has no heading. Measured: ${JSON.stringify(m.pairs)}. Also visible in the coder's screenshots 20 and 31.`);
    }
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'tile-headings', 'Leads by source: the headings Leads / Became clients / Value won against the numbers below them');
    check(`Tile column headings measured against the first row: ${m.aligned ? 'aligned' : 'NOT aligned (see findings)'}`);
    await p.context().close();
  });

  it('each "Leads by source" heading sits over its own column (fixed in round 2)', async () => {
    // "Leads" over the lead counts, "Became clients" over the clients
    // counts, "Value won" over the values; the "Share of leads" heading
    // (words for screen readers) is a grid cell of its own over the bars.
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=90`);
    await p.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
    expect((await measureHeadings(p)).aligned).toBe(true);
  });
});

async function measureHeadings(p: Page) {
  return p.evaluate(() => {
    const tile = document.querySelector('[data-testid="leads-by-source"]')!;
    const heads = Array.from(tile.querySelectorAll<HTMLElement>('[role="columnheader"]'));
    const row = tile.querySelector('[data-testid^="leads-by-source-"]')!;
    const cells = Array.from(row.querySelectorAll<HTMLElement>('[role="cell"]'));
    const pairs = heads.map((h, i) => {
      const hr = h.getBoundingClientRect();
      const cr = cells[i]?.getBoundingClientRect();
      const style = getComputedStyle(h);
      return {
        heading: h.textContent?.trim(),
        headingX: [Math.round(hr.left), Math.round(hr.right)],
        cell: cells[i]?.textContent?.trim() || '(bar)',
        cellX: cr ? [Math.round(cr.left), Math.round(cr.right)] : null,
        visible: style.position !== 'absolute' && style.display !== 'none',
      };
    });
    const aligned = pairs
      .filter((x) => x.visible && x.cellX)
      .every((x) => x.headingX[0] < x.cellX![1] && x.headingX[1] > x.cellX![0] && Math.abs(x.headingX[1] - x.cellX![1]) < 40);
    return { aligned, pairs };
  });
}

describe('who sees the website form', () => {
  it('agent and viewer: no website form in Settings, and the database refuses it', async () => {
    for (const who of ['agent', 'viewer'] as const) {
      const p = await newPage(people[who]);
      await p.goto(`${app()}/settings?tab=deals`);
      await settle(p);
      await p.waitForTimeout(1500);
      expect(await p.getByTestId('website-form-card').count(), `${who} sees no website form`).toBe(0);
      expect(await p.locator('main').innerText()).not.toContain('wf_');
      await snap(p, who, 'settings-no-form', `${NAMES[who]}: Settings with no Website form`);
      const read = await people[who].db.rpc('website_form_settings', { p_account_id: acct() });
      const rotate = await people[who].db.rpc('rotate_website_form_key', { p_account_id: acct() });
      const update = await people[who].db.rpc('update_website_form', { p_account_id: acct(), p_allowed_origins: ['https://evil.example'], p_default_country_code: '1' });
      expect(read.error, `${who} read`).not.toBeNull();
      expect(rotate.error, `${who} rotate`).not.toBeNull();
      expect(update.error, `${who} update`).not.toBeNull();
      note(`${who} RPCs: read ${read.error?.message}; rotate ${rotate.error?.message}; update ${update.error?.message}`);
      await p.context().close();
    }
    const row = (await sql.query(`SELECT form_key, allowed_origins FROM website_forms WHERE account_id = $1`, [acct()])).rows[0];
    expect(row).toEqual({ form_key: formKey, allowed_origins: [siteOrigin] });
    check('Agent and viewer: Settings › Deals & currency shows no Website form and no key; website_form_settings, rotate_website_form_key and update_website_form all refuse them; the key and allowed site are unchanged');
  });
});

describe('phone', () => {
  async function editorFits(p: Page, label: string) {
    const editor = p.getByTestId('lead-source-editor');
    await editor.waitFor({ timeout: 10_000 });
    await p.waitForTimeout(400);
    const box = await p.evaluate(() => {
      const form = document.querySelector('[data-testid="lead-source-editor"]')!;
      const pop = (form.closest('[data-slot="popover-content"]') as HTMLElement | null) ?? (form as HTMLElement);
      const r = pop.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight };
    });
    const small = await smallTargets(p, '[data-testid="lead-source-editor"]');
    note(`Phone editor (${label}): box ${JSON.stringify(box)}; under 44px: ${small.join(', ') || 'none'}`);
    return { box, small };
  }

  it('owner, light: the editor fits the screen and its controls are 44px (card sheet, contact panel, card form)', async () => {
    const p = await newPage(people.owner, { phone: true, scheme: 'light' });
    await p.goto(`${app()}/boards`);
    await openCardById(p, ids.taraSecond);
    await p.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).click();
    await p.getByTestId('lead-source-editor').getByRole('combobox', { name: 'Source' }).click();
    await p.getByRole('option', { name: 'Referral', exact: true }).click();
    await p.getByTestId('lead-source-editor').getByPlaceholder('Search contacts').fill('Kabir');
    await p.getByTestId('lead-source-editor').getByRole('option', { name: /Kabir Rao/ }).waitFor({ timeout: 10_000 });
    const a = await editorFits(p, 'Opportunity card sheet, Referral with a search hit');
    await snap(p, 'owner', 'phone-light-editor-sheet', 'Phone, light: the editor on Tara\'s card (Referral, search hit) inside the screen');
    await p.getByTestId('lead-source-editor').getByRole('button', { name: 'Cancel' }).click();

    await openContact(p, 'Lina Das');
    await sheet(p).getByRole('button', { name: 'Change lead source' }).click();
    const b = await editorFits(p, 'contact panel, Referral with a referrer');
    await snap(p, 'owner', 'phone-light-editor-contact', 'Phone, light: the editor on Lina\'s contact (Referral, Kabir Rao)');
    await p.getByTestId('lead-source-editor').getByRole('button', { name: 'Cancel' }).click();

    await p.goto(`${app()}/boards?board=${ptBoard}`);
    await pipeBoard(p).locator('[data-card-id]', { hasText: 'Isha trial' }).locator('button').first().click({ timeout: 20_000 });
    await sheet(p).getByTestId('lead-source-field').waitFor({ timeout: 15_000 });
    await p.waitForTimeout(500);
    const sideways = () =>
      p.evaluate(() => {
        const fs = document.querySelector<HTMLElement>('[data-slot="sheet-content"] fieldset');
        if (!fs) return null;
        const wide = Array.from(fs.querySelectorAll<HTMLElement>('*'))
          .filter((el) => el.getBoundingClientRect().right - fs.getBoundingClientRect().left > fs.clientWidth + fs.scrollLeft + 1 && el.children.length === 0)
          .slice(0, 3)
          .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 20)}"`);
        return { scrollWidth: fs.scrollWidth, clientWidth: fs.clientWidth, scrollLeft: Math.round(fs.scrollLeft), wide };
      });
    const formBefore = await sideways();
    await snap(p, 'owner', 'phone-light-card-form', 'Phone, light: Isha\'s card form before opening the editor');
    await sheet(p).getByRole('button', { name: 'Change lead source' }).click();
    const c = await editorFits(p, 'custom board card form, Other with a note');
    const formOpen = await sideways();
    await snap(p, 'owner', 'phone-light-editor-card-form', 'Phone, light: the editor on Isha\'s card form (Other)');
    await p.getByTestId('lead-source-editor').getByRole('button', { name: 'Cancel' }).click();
    await p.waitForTimeout(400);
    const formAfter = await sideways();
    note(`Phone card form sideways: before ${JSON.stringify(formBefore)}; editor open ${JSON.stringify(formOpen)}; after Cancel ${JSON.stringify(formAfter)}`);
    if (formBefore && formBefore.scrollWidth > formBefore.clientWidth + 1) {
      findings.push(`LOW: on a phone the card form (Edit card sheet) is wider than the sheet (${formBefore.scrollWidth}px of ${formBefore.clientWidth}px; e.g. ${formBefore.wide.join(', ') || 'the status buttons'}), so it can scroll sideways; opening the lead source editor ${formOpen && formOpen.scrollLeft > 0 ? `scrolls it ${formOpen.scrollLeft}px sideways, cutting off the labels on the left` : 'did not scroll it'}${formAfter && formAfter.scrollLeft > 0 ? `, and it stays scrolled after Cancel (${formAfter.scrollLeft}px)` : ''}.`);
    }

    for (const [where, r] of [['card sheet', a], ['contact panel', b], ['card form', c]] as const) {
      expect(r.box.left, `${where}: left edge on screen`).toBeGreaterThanOrEqual(0);
      expect(r.box.right, `${where}: right edge on screen`).toBeLessThanOrEqual(r.box.vw);
    }
    const small = [...a.small, ...b.small, ...c.small];
    if (small.length) findings.push(`LOW: on a phone some lead source editor controls are under 44px: ${[...new Set(small)].join('; ')}`);
    check(`Phone (390px, light): the lead source editor stays inside the screen on the card sheet (${a.box.left}–${a.box.right}px), the contact panel (${b.box.left}–${b.box.right}px) and the card form (${c.box.left}–${c.box.right}px); controls under 44px: ${[...new Set(small)].join('; ') || 'none'}`);
    await p.context().close();
  });

  it('owner, dark: board chips and filter, the tile; nothing scrolls sideways', async () => {
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/boards?source=website`);
    await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
    expect(await smallTargets(p, '[data-testid="lead-source-filter"]')).toEqual([]);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    await snap(p, 'owner', 'phone-dark-board-website', 'Phone, dark: Opportunity filtered to Website');
    await p.goto(`${app()}/dashboard?range=90`);
    const tile = p.getByTestId('leads-by-source');
    await tile.waitFor({ timeout: 20_000 });
    await tile.scrollIntoViewIfNeeded();
    expect(await smallTargets(p, '[data-testid="leads-by-source"]')).toEqual([]);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    await snap(p, 'owner', 'phone-dark-tile', 'Phone, dark: Leads by source, 90 days');
    check('Phone (dark): the filter and the tile rows are at least 44px; Boards and Dashboard don\'t scroll sideways');
    await p.context().close();
  });

  it('Spanish strings (swapped in) fit the chips, filter, editor and tile on a phone', async () => {
    const ls = (es as unknown as { LeadSource: { sources: Record<string, string>; filter: Record<string, string>; tile: Record<string, string>; editor: Record<string, string> } }).LeadSource;
    const p = await newPage(people.viewer, { phone: true });
    await p.goto(`${app()}/boards`);
    await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
    await settle(p);
    const board = await p.evaluate(
      ({ sources, button }) => {
        for (const chip of Array.from(document.querySelectorAll<HTMLElement>('[data-lead-source]'))) chip.textContent = sources[chip.dataset.leadSource!] ?? chip.textContent;
        const f = document.querySelector('[data-testid="lead-source-filter"] [data-slot="select-value"]') ?? document.querySelector('[data-testid="lead-source-filter"] span');
        if (f) f.textContent = button;
        const over: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-lead-source], [data-testid="lead-source-filter"]'))) {
          const r = el.getBoundingClientRect();
          if (!r.width) continue;
          // Cards in later columns sit off screen in the board's own sideways scroller, by design.
          if (el.scrollWidth > el.clientWidth + 1) over.push(`"${el.textContent}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        return { over, doc: document.documentElement.scrollWidth - innerWidth };
      },
      { sources: ls.sources, button: ls.filter.button.replace('{source}', ls.filter.all) },
    );
    note(`Spanish on the phone board: ${JSON.stringify(board)}`);
    await snap(p, 'viewer', 'phone-es-board', 'Phone: Spanish chip names and "Origen: Todos" swapped into the board');
    expect(board.over).toEqual([]);
    expect(board.doc).toBeLessThanOrEqual(1);

    await p.goto(`${app()}/dashboard?range=90`);
    await p.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
    const tile = await p.evaluate(
      ({ sources, tile }) => {
        const root = document.querySelector<HTMLElement>('[data-testid="leads-by-source"]')!;
        const heads = Array.from(root.querySelectorAll<HTMLElement>('[role="columnheader"]'));
        [tile.source, tile.share, tile.leads, tile.clients, tile.value].forEach((txt, i) => {
          if (!heads[i]) return;
          // The share heading's words are for screen readers only, inside it.
          const sr = heads[i].querySelector<HTMLElement>(':scope > .sr-only');
          (sr ?? heads[i]).textContent = txt;
        });
        root.querySelector('h2, h3, [id]')!.textContent = tile.title;
        // The source name is the row's link (round 2).
        for (const a of Array.from(root.querySelectorAll<HTMLElement>('[data-testid^="lead-source-tile-link-"]'))) {
          a.textContent = sources[a.dataset.testid!.replace('lead-source-tile-link-', '')];
        }
        const over: string[] = [];
        for (const el of Array.from(root.querySelectorAll<HTMLElement>('[role="cell"], [role="columnheader"], [data-testid^="lead-source-tile-link-"]'))) {
          if (getComputedStyle(el).position === 'absolute' || !el.getBoundingClientRect().width || el.querySelector(':scope > .sr-only')) continue;
          if (el.scrollWidth > el.clientWidth + 1) over.push(`"${el.textContent}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        // Round 2: no source name is split mid-word ("Recomendació / n"):
        // every Spanish name's words, on one line in the link's font, fit it.
        const split: string[] = [];
        const link = root.querySelector<HTMLElement>('[data-testid^="lead-source-tile-link-"]');
        if (link) {
          for (const w of Object.values(sources).join(' ').split(/\s+/).filter(Boolean)) {
            const s = document.createElement('span');
            s.textContent = w;
            s.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;';
            link.appendChild(s);
            const px = s.getBoundingClientRect().width;
            s.remove();
            if (px > link.clientWidth + 1) split.push(`"${w}" ${Math.ceil(px)}>${link.clientWidth}`);
          }
        }
        return { over, split, wide: root.scrollWidth - root.clientWidth, doc: document.documentElement.scrollWidth - innerWidth };
      },
      { sources: ls.sources as Record<string, string>, tile: ls.tile },
    );
    note(`Spanish in the phone tile: ${JSON.stringify(tile)}`);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'viewer', 'phone-es-tile', 'Phone: Spanish "Leads por origen" swapped into the tile');
    expect(tile.wide).toBeLessThanOrEqual(1);
    expect(tile.doc).toBeLessThanOrEqual(1);
    if (tile.over.length) findings.push(`LOW: Spanish strings in the phone tile are cut off: ${tile.over.join('; ')}`);
    // Round 2: they fit.
    expect(tile.over).toEqual([]);
    expect(tile.split, 'no Spanish source name split mid-word').toEqual([]);

    const o = await newPage(people.owner, { phone: true });
    await o.goto(`${app()}/boards`);
    await openCardById(o, ids.taraSecond);
    await o.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).click();
    await o.getByTestId('lead-source-editor').waitFor({ timeout: 10_000 });
    const editor = await o.evaluate((ed) => {
      const root = document.querySelector<HTMLElement>('[data-testid="lead-source-editor"]')!;
      const labels = Array.from(root.querySelectorAll<HTMLElement>('label'));
      if (labels[0]) labels[0].textContent = ed.source;
      if (labels[1]) labels[1].textContent = ed.note;
      const ps = Array.from(root.querySelectorAll<HTMLElement>('p'));
      ps[ps.length - 1].textContent = ed.help;
      const btns = Array.from(root.querySelectorAll<HTMLElement>('button'));
      const last = btns.slice(-2);
      if (last[0]) last[0].textContent = ed.cancel;
      if (last[1]) last[1].textContent = ed.save;
      const over: string[] = [];
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('label, p, button'))) if (el.scrollWidth > el.clientWidth + 1) over.push(`"${el.textContent?.slice(0, 30)}" ${el.scrollWidth}>${el.clientWidth}`);
      const r = (root.closest('[data-slot="popover-content"]') ?? root).getBoundingClientRect();
      return { over, left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
    }, ls.editor);
    note(`Spanish in the phone editor: ${JSON.stringify(editor)}`);
    await snap(o, 'owner', 'phone-es-editor', 'Phone: Spanish labels, help and buttons swapped into the editor');
    expect(editor.over).toEqual([]);
    expect(editor.right).toBeLessThanOrEqual(editor.vw);
    check(`Spanish strings swapped in on a phone: chips ("${ls.sources.meta_ad}", "${ls.sources.referral}"…) and "Origen: Todos" fit with nothing scrolling sideways; the editor's labels, help and buttons fit inside the screen; the tile with "${ls.tile.clients}" doesn't scroll sideways${tile.over.length ? ` (cut off: ${tile.over.join('; ')})` : ''}`);
    await p.context().close();
    await o.context().close();
  });
});

describe('no polling', () => {
  for (const [where, url, ready] of [
    ['Boards', '/boards', 'opportunity-board'],
    ['Dashboard', '/dashboard?range=30', 'leads-by-source'],
  ] as const) {
    it(`${where}: no data calls over 20 s idle`, async () => {
      const p = await newPage(people.owner);
      await p.goto(`${app()}${url}`);
      await p.getByTestId(ready).waitFor({ timeout: 20_000 });
      await settle(p);
      await p.waitForTimeout(2000);
      const calls: string[] = [];
      p.on('request', (r) => {
        if (!r.url().includes('/api/')) return;
        const body = r.postData() ?? '';
        calls.push(body.includes('touch_presence') ? 'touch_presence' : `${r.method()} ${r.url().replace(app(), '')} ${body.slice(0, 60)}`);
      });
      await p.waitForTimeout(20_000);
      const other = calls.filter((c) => c !== 'touch_presence');
      note(`${where} idle 20 s: ${calls.length} /api calls (${calls.filter((c) => c === 'touch_presence').length} presence heartbeat); others: ${other.join(' | ') || 'none'}`);
      expect(other).toEqual([]);
      check(`${where}: 20 s idle, no data calls apart from the presence heartbeat (${calls.length - other.length})`);
      await p.context().close();
    });
  }
});

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    check(`Uncaught page errors in the run: ${pageErrors.length}`);
    expect(pageErrors).toEqual([]);
  });
});
