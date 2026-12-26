// Lead source (part 5), round 3: the TESTER's own run, apart from the
// coder's lead-source.browser.test.ts and the earlier testers' files.
// A failure is written down as a finding (with a screenshot) and the run
// goes on, so one run gives the whole picture; round 4: every round-3
// finding is fixed, so the last test fails the run on any finding (the
// checks for those findings now expect the fixed behaviour), and checks
// for the other round-4 fixes are added (L-2, L-4, L-6, L-7).
//
// Focus: what round 3 changed, as a person sees it. A known person who
// posts the website form again; the refused-site notice (Add it, Dismiss,
// www); the snippet's own error words (English and Spanish); a new form
// code; the Dashboard tile's rows and notes; Contacts and the filtered
// board after an edit; the owner's standing rules (hand cursor, 44px
// taps, no sideways scroll, roles, no loading words); and a short pass
// over round 2.
//
// Two accounts: A (rupees) with an owner, an admin, an agent and a
// viewer, seeded with a card for every lead source; B (owner only) whose
// form never gets a site at first.
//
// Round 5: Add it and Save on a list someone else changed meanwhile, and
// the summary when website leads arrive together (at the end).
//
// Screenshots and report.md go to e2e-screenshots/lead-source-r3-qa/.
// Script posts come from public-looking (benchmark-range) addresses:
// since round 4 posts with no address share one bucket per route.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/lead-source-r3-qa.browser.test.ts
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { generateApiKey } from '@/lib/api-keys/keys';
import { buildFormSnippet, formEndpoint, type SnippetLabels } from '@/lib/lead-source/website-form';
import en from '../../messages/en.json';
import es from '../../messages/es.json';
import { createCoach, pgClient, type Coach } from '../session';
import { sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-source-r3-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const PNID = `e2e-pnid-lsr3-${randomUUID().slice(0, 8)}`;
const T = 180_000;
const LOADING_WORDS = /\b(loading|waking|please wait|cargando|carregando)\b/i;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
type Who = Role | 'visitor' | 'solo';
const NAMES: Record<Role | 'solo', string> = {
  owner: 'R3 Mira Owner',
  admin: 'R3 Dhruv Admin',
  agent: 'R3 Anya Agent',
  viewer: 'R3 Veer Viewer',
  solo: 'R3 Neel Solo',
};
const SRC = en.LeadSource.sources as Record<string, string>;
const EN_SET = en.LeadSource.settings;
const ES_LS = es.LeadSource as unknown as {
  sources: Record<string, string>;
  settings: Record<string, string>;
  snippet: SnippetLabels;
  filter: Record<string, string>;
  tile: Record<string, string>;
};
const THANKS = en.LeadSource.snippet.thanks;
const FAILED = en.LeadSource.snippet.failed;
const BAD_PHONE = en.LeadSource.snippet.badPhone;
const BAD_EMAIL = en.LeadSource.snippet.badEmail;
const ALREADY = en.LeadSource.snippet.alreadyReceived;

// People (all names start "R3 " so they can't clash with other files).
const KAVYA = { name: 'R3 Kavya Known', phone: '+919844300001', wa: '919844300001' };
const MEERA = { name: 'R3 Meera Ad', phone: '+919844300002' };
const LEENA = { name: 'R3 Leena Leadform', phone: '+919844300003' };
const ROHAN = { name: 'R3 Rohan Referral', phone: '+919844300004' };
const MANAV = { name: 'R3 Manav Hand', phone: '+919844300005' };
const ISHAAN = { name: 'R3 Ishaan Imported', phone: '+919844300006' };
const OJAS = { name: 'R3 Ojas Other', phone: '+919844300007' };
const WEBOLD = { name: 'R3 Old Website', phone: '+919844300008' };
const WEBNOW = { name: 'R3 Recent Website', phone: '+919844300009' };
const IMRAN = { name: 'R3 Imran Import', phone: '+919844300010', wa: '919844300010' };
const TANVI = { name: 'R3 Tanvi New', phone: '98443 00011', wa: '919844300011', email: 'tanvi.r3@example.com', msg: 'Hi! Can you help me lose 5 kg before March?' };
const HARI = { name: 'R3 Hari Hand', phone: '+919844300012', wa: '919844300012' };
const ISHA = { name: 'R3 Isha Csv', phone: '+919844300013', wa: '919844300013' };

const people = {} as Record<Role, Coach>;
let solo: Coach;
const sql = pgClient();
let browser: Browser;
let site: Server;
let port = 0;
let bare = '';
let www = '';
let elsewhere = '';
let keyA = '';
let oldKeyA = '';
let keyB = '';
let apiKey = '';
const ids: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const findings: string[] = [];
const notes: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;
const acct = () => people.owner.accountId;

// ---------------------------------------------------------------- report

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Lead source (part 5) round 3 tester browser run (round 4: findings fail the run)',
      '',
      '## Findings',
      ...(findings.length ? findings.map((c) => `- ${c}`) : ['- none']),
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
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
const check = (t: string, pic?: string) => {
  checks.push(`PASS: ${t}${pic ? ` [${pic}]` : ''}`);
  writeReport();
};
const note = (t: string) => {
  notes.push(t);
  writeReport();
};
function finding(level: 'HIGH' | 'MEDIUM' | 'LOW', t: string, pic?: string) {
  const line = `${level}: ${t}${pic ? ` [${pic}]` : ''}`;
  findings.push(line);
  checks.push(`FAIL (${level}): ${t}${pic ? ` [${pic}]` : ''}`);
  writeReport();
}
/** A soft assertion: true when it holds; otherwise a finding. */
function soft(ok: boolean, level: 'HIGH' | 'MEDIUM' | 'LOW', failText: string, pic?: string): boolean {
  if (!ok) finding(level, failText, pic);
  return ok;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Runs a block; anything it throws is a finding (with a screenshot of `p`), not a stop. */
async function step(label: string, p: Page | null, fn: () => Promise<void>, level: 'HIGH' | 'MEDIUM' | 'LOW' = 'MEDIUM') {
  try {
    await fn();
  } catch (err) {
    const msg = (err as Error).message.split('\n')[0].slice(0, 300);
    let pic = '';
    if (p && !p.isClosed()) pic = await snap(p, 'visitor', `error-${label.replace(/\W+/g, '-').slice(0, 40)}`, `Where "${label}" stopped`).catch(() => '');
    finding(level, `${label}: could not finish (${msg})`, pic);
  }
}

/** A loading word a person can see (sr-only text left out), or null. */
async function visibleWord(p: Page): Promise<string | null> {
  return p.evaluate((src) => {
    const re = new RegExp(src, 'i');
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const m = (n.textContent ?? '').match(re);
      if (!m) continue;
      const el = n.parentElement;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width <= 2 || r.height <= 2 || st.visibility === 'hidden' || el.closest('.sr-only, [aria-hidden="true"], script, style, noscript')) continue;
      return m[0];
    }
    return null;
  }, LOADING_WORDS.source);
}

async function settle(p: Page) {
  await p.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  await p.waitForTimeout(250);
}

async function snap(p: Page, who: Who, name: string, what: string): Promise<string> {
  const n = (shot += 1);
  const file = `${String(n).padStart(3, '0')}-${who}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  const where = p.url().replace(app(), '').replace(`:${port}`, ':PORT');
  const by = who === 'visitor' ? 'Visitor' : `${NAMES[who]} (${who})`;
  shots.push(`| ${n} | ${file} | ${where} | ${by}: ${what.replace(/\|/g, '/')} |`);
  writeReport();
  return file;
}

async function newPage(who: Coach | null, opts: { phone?: boolean; scheme?: 'dark' | 'light' } = {}): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: opts.scheme ?? 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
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
  await p.addInitScript((mode) => localStorage.setItem('wacrm.mode', mode), opts.scheme ?? 'dark');
  return p;
}

// ---------------------------------------------------------------- page helpers

const oppBoard = (p: Page) => p.getByTestId('opportunity-board');
const contactsTable = (p: Page) => p.locator('main table tbody');
const sheet = (p: Page) => p.locator('[data-slot="sheet-content"]').last();
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));

async function boardCards(p: Page): Promise<{ id: string; source: string; label: string }[]> {
  return oppBoard(p)
    .locator('[data-card-id]')
    .evaluateAll((cards) =>
      cards.map((c) => ({
        id: c.getAttribute('data-card-id') ?? '',
        source: c.querySelector('[data-lead-source]')?.getAttribute('data-lead-source') ?? 'none',
        label: (c.querySelector('[data-lead-source]')?.textContent ?? '').trim(),
      })),
    );
}

async function rowChip(p: Page, name: string): Promise<string> {
  return contactsTable(p).locator('tr', { hasText: name }).first().locator('[data-lead-source]').first().innerText({ timeout: 2000 }).catch(() => '');
}

async function openOppCard(p: Page, dealId: string) {
  const card = oppBoard(p).locator(`[data-card-id="${dealId}"]`);
  await card.waitFor({ timeout: 20_000 });
  await card.locator('[aria-label^="Open "]').first().click();
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
}

async function openContact(p: Page, name: string) {
  await contactsTable(p).getByText(name, { exact: false }).first().click({ timeout: 20_000 });
  await sheet(p).getByTestId('lead-source-field').waitFor({ timeout: 15_000 });
}

async function editSource(p: Page, source: string, opts: { note?: string } = {}) {
  const editor = p.getByTestId('lead-source-editor');
  await editor.waitFor({ timeout: 10_000 });
  await editor.getByRole('combobox', { name: 'Source' }).click();
  await p.getByRole('option', { name: source, exact: true }).click();
  if (opts.note !== undefined) await editor.getByPlaceholder('Where did they hear about you?').fill(opts.note);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
}

/** Waits for the page's finite animations (a popover's zoom-in) to end; looping ones (shimmer) are left alone. */
async function animationsDone(p: Page) {
  await p.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
      new Promise((r) => setTimeout(r, 2000)),
    ]),
  );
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
          if (r.bottom < 0 || r.top > innerHeight) continue;
          if (Math.round(r.height) < (min as number) || Math.round(r.width) < (min as number)) {
            const name = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
            out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
      }
      return [...new Set(out)];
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
        if (cursor !== 'pointer' && cursor !== 'grab') bad.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}": ${cursor}`);
      }
    }
    return [...new Set(bad)];
  }, root);
}

/** The tile's rows as source -> "leads/won". */
async function tileRows(p: Page): Promise<Record<string, string>> {
  const rows = await p
    .getByTestId('leads-by-source')
    .locator('[data-testid^="leads-by-source-"]')
    .evaluateAll((rs) =>
      rs.map((r) => {
        const cells = Array.from(r.querySelectorAll('[role="cell"]')).map((c) => (c.textContent ?? '').trim());
        return [r.getAttribute('data-testid')!.replace('leads-by-source-', ''), cells[2], cells[3]] as const;
      }),
    );
  const out: Record<string, string> = {};
  for (const [s, l, w] of rows) out[s] = `${Number(l.replace(/\D/g, ''))}/${Number(w.replace(/\D/g, ''))}`;
  return Object.fromEntries(Object.entries(out).sort());
}

// ---------------------------------------------------------------- data helpers

async function contactByPhone(digits: string, account = acct()) {
  const r = await sql.query(
    `SELECT id, name, email, lead_source, lead_source_detail FROM contacts
      WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') = $2`,
    [account, digits],
  );
  return r.rows[0] as { id: string; name: string; email: string | null; lead_source: string; lead_source_detail: Record<string, unknown> } | undefined;
}

async function dealsOf(contactId: string) {
  const r = await sql.query(
    `SELECT d.id, d.status, d.lead_source FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
      WHERE d.contact_id = $1 AND p.is_enquiries ORDER BY d.created_at`,
    [contactId],
  );
  return r.rows as { id: string; status: string; lead_source: string }[];
}

const countOf = async (q: string, args: unknown[]) => Number((await sql.query(q, args)).rows[0].n);
const websiteLeadsFor = (contactId: string) =>
  sql.query(`SELECT user_id FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [contactId]).then((r) => r.rows.map((x) => x.user_id as string).sort());
const notesOf = (contactId: string) =>
  sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1 ORDER BY created_at`, [contactId]).then((r) => r.rows.map((x) => x.note_text as string));
const formRow = (account: string) =>
  sql
    .query(`SELECT form_key, allowed_origins, refused_origin, refused_count FROM website_forms WHERE account_id = $1`, [account])
    .then((r) => r.rows[0] as { form_key: string; allowed_origins: string[]; refused_origin: string | null; refused_count: number } | undefined);

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 12_000): Promise<T> {
  const until = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 400));
    v = await fn();
  }
  return v;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A form post from Node, as a browser on `origin` would send it (null: no Origin). */
let visitorN = 0;
const visitor = () => { visitorN += 1; return `198.18.${64 + Math.floor(visitorN / 250)}.${(visitorN % 250) + 1}`; };
async function postForm(key: string, origin: string | null, fields: Record<string, string>) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': visitor() };
  if (origin) headers.origin = origin;
  return fetch(new URL(`/api/forms/${key}`, app()), { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}

/** A signed WhatsApp Cloud API text message, with an ad referral when `ad` is given. */
async function waMessage(from: string, name: string, text: string, ad?: { id: string; headline: string }) {
  const message: Record<string, unknown> = { from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } };
  if (ad) message.referral = { source_url: `https://fb.me/${ad.id}`, source_id: ad.id, source_type: 'ad', headline: ad.headline, body: 'Message us', media_type: 'image', ctwa_clid: `clid-${ad.id}` };
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba-r3', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550004444', phone_number_id: PNID },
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

async function api(body: unknown) {
  const res = await fetch(new URL('/api/v1/contacts', app()), {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, source: ((json?.data ?? json) as Record<string, unknown> | null)?.lead_source };
}

/** Fills and sends the pasted form on a visitor's page; returns what the form says after. */
async function sendSnippet(v: Page, f: { name?: string; phone: string; email?: string; message?: string }, labels: SnippetLabels = en.LeadSource.snippet) {
  if (f.name !== undefined) await v.getByPlaceholder(labels.name).fill(f.name);
  await v.getByPlaceholder(labels.phone).fill(f.phone);
  await v.getByPlaceholder(labels.email).fill(f.email ?? '');
  await v.getByPlaceholder(labels.message).fill(f.message ?? '');
  await v.evaluate(() => {
    const st = document.querySelector('.pushup-form-status');
    if (st) st.textContent = '';
  });
  await v.getByRole('button', { name: labels.send }).click();
  const said = await poll(async () => ((await v.locator('.pushup-form-status').textContent()) ?? '').trim(), (t) => t !== '' && t !== labels.sending, 15_000);
  return said;
}

function sitePage(body: string, lang = 'en') {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coach Mira</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:32px auto;padding:0 16px;color:#111;background:#fff}
.pushup-form{display:grid;gap:10px}.pushup-form input,.pushup-form textarea{padding:10px;border:1px solid #bbb;border-radius:8px;font:inherit}
.pushup-form button{padding:12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer}
.pushup-form-status{font-weight:600}</style></head>
<body><h1>Coaching with Mira</h1>${body}</body></html>`;
}
const snippetFor = (key: string, labels?: SnippetLabels) => buildFormSnippet({ endpoint: formEndpoint(app(), key), labels });

// ---------------------------------------------------------------- setup

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeReport();
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [acct(), r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = acct();
  }
  solo = await createCoach(NAMES.solo);
  const owner = people.owner.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = ANY($1::uuid[])`, [[acct(), solo.accountId]]);
  await sql.query(`SELECT ensure_enquiries_pipeline($1)`, [acct()]);
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [owner, acct(), PNID, encrypt('e2e-token-meta-will-refuse')],
  );

  const contact = async (phone: string, name: string, source: string, detail: Record<string, unknown> = {}, daysAgo = 0) =>
    (
      await sql.query(
        `INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb, now() - make_interval(days => $7::int)) RETURNING id`,
        [owner, acct(), phone, name, source, JSON.stringify(detail), daysAgo],
      )
    ).rows[0].id as string;
  const chat = async (contactId: string, agent: string | null) =>
    (
      await sql.query(
        `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
        [owner, acct(), contactId, agent],
      )
    ).rows[0].id as string;
  const enquiry = async (contactId: string, chatId: string | null, source: string, detail: Record<string, unknown>, daysAgo: number) => {
    const id = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3,$4,$5::jsonb) AS id`, [acct(), contactId, chatId, source, JSON.stringify(detail)])).rows[0].id as string;
    await sql.query(`UPDATE deals SET created_at = now() - make_interval(days => $2::int) WHERE id = $1`, [id, daysAgo]);
    return id;
  };
  const win = async (dealId: string, value: number, closedDaysAgo: number) => {
    await sql.query(
      `UPDATE deals d SET stage_id = s.id, status = 'won', value = $2 FROM pipeline_stages s
        WHERE d.id = $1 AND s.pipeline_id = d.pipeline_id AND s.stage_key = 'won'`,
      [dealId, value],
    );
    await sql.query(`UPDATE deals SET closed_at = now() - make_interval(days => $2::int) WHERE id = $1`, [dealId, closedDaysAgo]);
  };

  const ad = { ad_id: '1203330001', ad_name: 'R3 Holi shred', ad_type: 'ad', ad_url: 'https://fb.me/r3holi' };
  ids.kavya = await contact(KAVYA.phone, KAVYA.name, 'whatsapp', {}, 2);
  ids.kavyaDeal = await enquiry(ids.kavya, await chat(ids.kavya, people.agent.id), 'whatsapp', {}, 2);
  ids.meera = await contact(MEERA.phone, MEERA.name, 'meta_ad', ad, 1);
  ids.meeraDeal = await enquiry(ids.meera, await chat(ids.meera, null), 'meta_ad', ad, 1);
  ids.leena = await contact(LEENA.phone, LEENA.name, 'meta_lead_form', { form_name: 'R3 Spring form' }, 3);
  ids.leenaDeal = await enquiry(ids.leena, null, 'meta_lead_form', { form_name: 'R3 Spring form' }, 3);
  ids.rohan = await contact(ROHAN.phone, ROHAN.name, 'referral', { referred_by_contact_id: ids.kavya, note: 'Office friend' }, 4);
  ids.rohanDeal = await enquiry(ids.rohan, await chat(ids.rohan, people.agent.id), 'referral', { referred_by_contact_id: ids.kavya, note: 'Office friend' }, 4);
  ids.manav = await contact(MANAV.phone, MANAV.name, 'manual', {}, 5);
  ids.manavDeal = await enquiry(ids.manav, null, 'manual', {}, 5);
  ids.ishaan = await contact(ISHAAN.phone, ISHAAN.name, 'import', {}, 6);
  ids.ishaanDeal = await enquiry(ids.ishaan, null, 'import', {}, 6);
  ids.ojas = await contact(OJAS.phone, OJAS.name, 'other', { note: 'Flyer at the gym' }, 10);
  ids.ojasDeal = await enquiry(ids.ojas, null, 'other', { note: 'Flyer at the gym' }, 10);
  await win(ids.ojasDeal, 12000, 5);
  // Came in 60 days ago, won 45 days ago: in the 90-day tile, off the board (closed over 30 days ago).
  ids.webold = await contact(WEBOLD.phone, WEBOLD.name, 'website', { page_url: 'https://coach-mira.example/plans' }, 60);
  ids.weboldDeal = await enquiry(ids.webold, null, 'website', { page_url: 'https://coach-mira.example/plans' }, 60);
  await win(ids.weboldDeal, 20000, 45);
  ids.webnow = await contact(WEBNOW.phone, WEBNOW.name, 'website', { page_url: 'https://coach-mira.example/' }, 2);
  ids.webnowDeal = await enquiry(ids.webnow, null, 'website', { page_url: 'https://coach-mira.example/' }, 2);
  // Known, no card.
  ids.imran = await contact(IMRAN.phone, IMRAN.name, 'import', {}, 8);

  const key = generateApiKey();
  apiKey = key.plaintext;
  await sql.query(
    `INSERT INTO api_keys (account_id, created_by, name, key_prefix, key_hash, scopes) VALUES ($1,$2,'QA r3',$3,$4,$5)`,
    [acct(), owner, key.prefix, key.hash, ['contacts:read', 'contacts:write']],
  );

  // The coach's site, by name (coach-r3.test, www.coach-r3.test and
  // another site, elsewhere-r3.test, all this machine): each path serves
  // one form code.
  site = createServer((req, res) => {
    const u = req.url ?? '/';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (u.startsWith('/old')) return res.end(sitePage(snippetFor(oldKeyA)));
    if (u.startsWith('/b')) return res.end(sitePage(snippetFor(keyB)));
    if (u.startsWith('/es')) return res.end(sitePage(snippetFor(keyA, ES_LS.snippet), 'es'));
    return res.end(sitePage(snippetFor(keyA)));
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  port = (site.address() as AddressInfo).port;
  bare = `http://coach-r3.test:${port}`;
  www = `http://www.coach-r3.test:${port}`;
  elsewhere = `http://elsewhere-r3.test:${port}`;
  browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP coach-r3.test 127.0.0.1, MAP www.coach-r3.test 127.0.0.1, MAP elsewhere-r3.test 127.0.0.1'],
  });
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => site?.close(r));
  await sql.end();
});

// ---------------------------------------------------------------- 1. the refused website (account A)

describe('refused website, Add it, www (account A)', () => {
  it('owner (laptop, light): off notice and help line; a post from the unlisted site shows "Posts from … were refused"; admin sees it on a phone; agent and viewer see none of it; Add it works within a minute; www works too', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('refused site', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      const card = p.getByTestId('website-form-card');
      await card.waitFor({ timeout: 20_000 });
      const text = await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => /wf_[0-9a-f]{32}/.test(t));
      keyA = text.match(/wf_[0-9a-f]{32}/)![0];
      const off = await p.getByTestId('website-form-off').innerText().catch(() => '');
      const help = await p.getByTestId('website-form-builder-help').innerText().catch(() => '');
      await p.getByTestId('website-form-builder-help').scrollIntoViewIfNeeded().catch(() => {});
      const pic0 = await snap(p, 'owner', 'settings-off-help', 'Settings › Website form with no site listed: the "form is off" notice and the site-builder help line');
      soft(off.includes(EN_SET.offUntilSite.split('.')[0]), 'MEDIUM', `No "form is off" notice with no site listed (saw "${off}")`, pic0);
      if (soft(help === EN_SET.originsBuilderHelp, 'LOW', `The site-builder help line reads "${help}"`, pic0)) check(`Settings shows the site-builder help line: "${help}"`, pic0);

      // The visitor on the coach's site, which isn't listed yet: once in Chromium, twice more by script.
      const v = await newPage(null, { scheme: 'light' });
      await v.goto(`${bare}/`);
      const said = await sendSnippet(v, { name: 'R3 Too Early', phone: '98443 00090', message: 'Hello?' });
      const picV = await snap(v, 'visitor', 'site-not-listed', `The coach's site before it is listed: the form says "${said}"`);
      await v.context().close();
      const r2 = await postForm(keyA, bare, { name: 'R3 Too Early 2', phone: '9844300091' });
      const r3 = await postForm(keyA, bare, { name: 'R3 Too Early 3', phone: '9844300092' });
      // Round 4 (L1): every refusal is counted. Posts within 5 s of a
      // write are counted in memory and written with the next refusal
      // that reads the form afresh, like this 4th one 5.5 s later.
      await sleep(5500);
      const r4 = await postForm(keyA, bare, { name: 'R3 Too Early 4', phone: '9844300096' });
      const none = !(await contactByPhone('919844300090')) && !(await contactByPhone('919844300091')) && !(await contactByPhone('919844300092')) && !(await contactByPhone('919844300096'));
      if (soft(said === FAILED && r2.status === 403 && r3.status === 403 && r4.status === 403 && none, 'HIGH', `With no site listed a post was not refused (form "${said}", ${r2.status}/${r3.status}/${r4.status}, saved: ${!none})`, picV)) {
        check(`No site listed: the visitor's form says "${said}"; script posts get ${r2.status}; nothing saved`, picV);
      }
      const row = await poll(() => formRow(acct()), (r) => r?.refused_count === 4);
      await p.reload();
      const notice = p.getByTestId('website-form-refused');
      await notice.waitFor({ timeout: 15_000 }).catch(() => {});
      const nText = (await notice.innerText().catch(() => '')).replace(/\s+/g, ' ');
      await notice.scrollIntoViewIfNeeded().catch(() => {});
      const ptr = await notPointer(p, '[data-testid="website-form-card"]');
      const pic1 = await snap(p, 'owner', 'settings-refused-notice', `After 4 refused posts from ${bare}: "${nText}"`);
      note(`Refused notice after 4 refused posts: DB ${JSON.stringify(row)}; shown "${nText}"`);
      const shownOk = soft(nText.includes(`Posts from ${bare} were refused`) && nText.includes('Add it') && nText.includes('Dismiss'), 'MEDIUM', `Settings doesn't name the refused site with Add it and Dismiss (reads "${nText}")`, pic1);
      if (shownOk) check(`Owner: Settings shows "${nText.split('.')[0]}." with Add it and Dismiss`, pic1);
      const m = nText.match(/\((\d+) posts?\)/);
      if (soft(
        !!m && Number(m[1]) === 4,
        'LOW',
        `Refused-site notice miscounts (round 4, L1): 4 posts from ${bare} were refused (three within a few seconds, one 5.5 s later), Settings says "(${m?.[1] ?? '?'} post${m?.[1] === '1' ? '' : 's'})", DB ${JSON.stringify(row)}`,
        pic1,
      )) check(`Every refused post is counted: 4 refused posts (three within seconds, one 5.5 s later) show as "(${m?.[1]} posts)"`, pic1);
      if (soft(ptr.length === 0, 'LOW', `Website form card controls without the hand cursor: ${ptr.join('; ')}`, pic1)) check('Every button on the Website form card, Add it and Dismiss included, shows the hand cursor', pic1);

      // Admin on a phone (dark): sees the notice; buttons finger-sized; nothing sideways; Spanish fits.
      const a = await newPage(people.admin, { phone: true });
      await a.goto(`${app()}/settings?tab=deals`);
      const an = a.getByTestId('website-form-refused');
      await an.waitFor({ timeout: 20_000 }).catch(() => {});
      await an.scrollIntoViewIfNeeded().catch(() => {});
      const aText = (await an.innerText().catch(() => '')).replace(/\s+/g, ' ');
      const aSmall = await smallTargets(a, '[data-testid="website-form-refused"]');
      const aSide = await sidewaysOverflow(a);
      const picA = await snap(a, 'admin', 'phone-refused-notice', `Phone, dark: the admin sees "${aText.slice(0, 60)}…"`);
      // Round 4 (L3): on a phone the buttons sit under the words, and the
      // address may break only at its parts (after "://", before a dot or the port).
      const layout = await a.evaluate(() => {
        const n = document.querySelector<HTMLElement>('[data-testid="website-form-refused"]');
        const words = n?.querySelector<HTMLElement>('span.min-w-0');
        const add = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-add"]');
        const dis = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-dismiss"]');
        const siteEl = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-site"]');
        if (!n || !words || !add || !dis || !siteEl) return null;
        const w = words.getBoundingClientRect();
        const b1 = add.getBoundingClientRect();
        const b2 = dis.getBoundingClientRect();
        // Each part of the address on one line (no break inside a part).
        const parts = Array.from(siteEl.querySelectorAll('span')).map((el) => Array.from(el.getClientRects()).filter((r) => r.width > 0.5).length);
        return { below: b1.top >= w.bottom - 1 && b2.top >= w.bottom - 1, heights: [Math.round(b1.height), Math.round(b2.height)], breaks: siteEl.querySelectorAll('wbr').length, partsOnOneLine: parts.every((x) => x === 1), over: n.scrollWidth - n.clientWidth };
      });
      note(`Phone notice layout (L3): ${JSON.stringify(layout)}`);
      if (soft(
        !!layout && layout.below && layout.heights.every((h) => h >= TAP_MIN) && layout.breaks >= 2 && layout.partsOnOneLine && layout.over <= 1,
        'LOW',
        `Phone refused-site notice (round 4, L3): buttons not under the words, under 44px, or the address breaks mid-part: ${JSON.stringify(layout)}`,
        picA,
      )) check(`Phone: Add it and Dismiss sit under the words (${layout?.heights.join('/')} px tall), and the address may break only after "://", before a dot or the port (${layout?.breaks} break points)`, picA);
      // Spanish words swapped in (the build is English-only; the words come from messages/es.json).
      const esFit = await a.evaluate(
        ({ msg, add, dismiss, help }) => {
          const n = document.querySelector<HTMLElement>('[data-testid="website-form-refused"]');
          if (!n) return { over: ['no notice'], doc: 0 };
          const span = n.querySelector<HTMLElement>('span.min-w-0');
          if (span) span.textContent = msg;
          const addB = n.querySelector<HTMLElement>('[data-testid="website-form-refused-add"]');
          const disB = n.querySelector<HTMLElement>('[data-testid="website-form-refused-dismiss"]');
          if (addB) addB.textContent = add;
          if (disB) disB.textContent = dismiss;
          const h = document.querySelector<HTMLElement>('[data-testid="website-form-builder-help"]');
          if (h) h.textContent = help;
          const over: string[] = [];
          for (const el of [span, addB, disB, h]) if (el && el.scrollWidth > el.clientWidth + 1) over.push(`"${(el.textContent ?? '').slice(0, 30)}" ${el.scrollWidth}>${el.clientWidth}`);
          return { over, doc: document.documentElement.scrollWidth - innerWidth };
        },
        {
          msg: ES_LS.settings.refused.replace('{site}', bare).replace(/\{count, plural.*\}\}/, m?.[1] === '1' ? '1 envío' : `${m?.[1] ?? 3} envíos`),
          add: ES_LS.settings.refusedAdd,
          dismiss: ES_LS.settings.refusedDismiss,
          help: ES_LS.settings.originsBuilderHelp,
        },
      );
      await a.waitForTimeout(150);
      const esSmall = await smallTargets(a, '[data-testid="website-form-refused"]');
      const picEs = await snap(a, 'admin', 'phone-refused-notice-es', 'Phone: the refused-site notice, its buttons and the help line with the Spanish words swapped in');
      await a.context().close();
      note(`Admin phone notice: "${aText}"; under 44px ${aSmall.join('; ') || 'none'}; sideways ${JSON.stringify(aSide)}; Spanish ${JSON.stringify(esFit)}, under 44px ${esSmall.join('; ') || 'none'}`);
      const adminOk =
        soft(aText.includes(`Posts from ${bare} were refused`), 'MEDIUM', `The admin doesn't see the refused-site notice ("${aText}")`, picA) &&
        soft(aSmall.length === 0 && esSmall.length === 0, 'LOW', `Refused-site notice buttons under 44px on a phone: ${[...aSmall, ...esSmall].join('; ')}`, picA) &&
        soft(aSide.document <= 1 && esFit.doc <= 1, 'MEDIUM', `Settings scrolls sideways on a phone with the notice (${JSON.stringify(aSide)}, Spanish ${esFit.doc}px)`, picA) &&
        soft(esFit.over.length === 0, 'LOW', `Spanish words cut off in the refused-site notice: ${esFit.over.join('; ')}`, picEs);
      if (adminOk) check('Admin on a phone (dark) sees the same notice; Add it and Dismiss are at least 44px; nothing scrolls sideways; the Spanish notice, buttons and help line fit', picA);

      // Agent and viewer: no website form, no notice, the refused site in none of the page's answers.
      for (const who of ['agent', 'viewer'] as const) {
        const q = await newPage(people[who], { scheme: who === 'agent' ? 'light' : 'dark' });
        const bodies: string[] = [];
        q.on('response', async (r) => {
          if (!r.url().startsWith(app())) return;
          if (!/json|text|javascript/.test(r.headers()['content-type'] ?? '')) return;
          bodies.push(await r.text().catch(() => ''));
        });
        await q.goto(`${app()}/settings?tab=deals`);
        await settle(q);
        await q.waitForTimeout(600);
        const cards = await q.getByTestId('website-form-card').count();
        const mainText = await q.locator('main').innerText().catch(() => '');
        const leak = bodies.some((b) => b.includes(`coach-r3.test:${port}`) || b.includes(keyA));
        const picR = await snap(q, who, 'settings-no-notice', `${NAMES[who]}: Settings › Deals & currency with no Website form and no refused-site notice`);
        await q.context().close();
        if (
          soft(cards === 0 && !mainText.includes('were refused') && !mainText.includes('Website form'), 'HIGH', `${who} sees the website form or the refused-site notice`, picR) &&
          soft(!leak, 'HIGH', `${who}'s Settings page data carries the form key or the refused site`, picR)
        ) {
          check(`${NAMES[who]} (${who}): no Website form and no refused-site notice on Settings; neither the form key nor the refused site is in any of the page's answers`, picR);
        }
      }

      // Add it: the site is saved and works within a minute (the visitor tries until it does).
      await p.getByTestId('website-form-refused-add').click();
      const t0 = Date.now();
      const toast = await p.getByText(`${bare} added. Its forms are accepted within a minute.`).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const saved = await poll(() => formRow(acct()), (r) => !!r && r.allowed_origins.length > 0);
      const gone = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000)) === 0;
      const offGone = (await p.getByTestId('website-form-off').count()) === 0;
      const box = await p.getByTestId('website-form-origins').inputValue();
      const pic2 = await snap(p, 'owner', 'settings-added', `Add it: "${bare}" saved; toast shown: ${toast}; the notice gone: ${gone}`);
      if (soft(
        same(saved?.allowed_origins, [bare]) && saved?.refused_origin === null && gone && offGone && box.includes(bare) && toast,
        'MEDIUM',
        `Add it didn't save the site cleanly: ${JSON.stringify(saved)}, notice gone ${gone}, off notice gone ${offGone}, box "${box}", toast ${toast}`,
        pic2,
      )) check(`Add it saves ${bare} as the only site, shows "${bare} added. Its forms are accepted within a minute.", clears both notices and puts the site in the box`, pic2);
      const v2 = await newPage(null, { scheme: 'light' });
      await v2.goto(`${bare}/`);
      let said2 = '';
      let tries = 0;
      while (Date.now() - t0 < 60_000) {
        tries += 1;
        said2 = await sendSnippet(v2, { name: 'R3 Added Site', phone: '98443 00093', message: `Try ${tries}` });
        if (said2 === THANKS) break;
        await sleep(2500);
      }
      const took = Math.round((Date.now() - t0) / 1000);
      const pic3 = await snap(v2, 'visitor', 'site-added-works', `After Add it the coach's site works: "${said2}" after ${took} s (${tries} tries)`);
      note(`Add it → the site's form worked after ${took} s, ${tries} tries ("${said2}")`);
      if (soft(said2 === THANKS, 'HIGH', `After Add it the coach's site still doesn't work after ${took} s ("${said2}")`, pic3)) check(`After Add it the visitor's form on ${bare} works within ${took} s (${tries} ${tries === 1 ? 'try' : 'tries'}): "${said2}"`, pic3);

      // www. in front of the listed bare site.
      await v2.goto(`${www}/plans`);
      const said3 = await sendSnippet(v2, { name: 'R3 Www Visitor', phone: '98443 00094' });
      const pic4 = await snap(v2, 'visitor', 'www-works', `The same form at ${www.replace(`:${port}`, ':PORT')}: "${said3}"`);
      await v2.context().close();
      const wc = await poll(() => contactByPhone('919844300094'), (c) => !!c, 6000);
      if (soft(said3 === THANKS && wc?.lead_source === 'website', 'HIGH', `www. in front of the listed site is refused ("${said3}")`, pic4)) check(`Bare site listed: the form at www.coach-r3.test works too ("${said3}", contact saved as Website)`, pic4);

      // Another site refused right after (the Wix case the help line names): does Settings show it?
      const e1 = await postForm(keyA, elsewhere, { name: 'R3 Elsewhere', phone: '9844300095' });
      await sleep(5500);
      const e2 = await postForm(keyA, elsewhere, { name: 'R3 Elsewhere', phone: '9844300095' });
      await sleep(1500);
      const rowE = await formRow(acct());
      await p.reload();
      await p.getByTestId('website-form-card').waitFor({ timeout: 15_000 });
      await p.getByTestId('website-form-snippet').waitFor({ timeout: 15_000 });
      const eText = await p.getByTestId('website-form-refused').innerText().catch(() => '');
      await p.getByTestId('website-form-origins').scrollIntoViewIfNeeded().catch(() => {});
      const pic5 = await snap(p, 'owner', 'settings-second-site', `Two posts from another site (${e1.status}/${e2.status}) a minute after Add it: notice "${eText.replace(/\s+/g, ' ')}"`);
      note(`Second refused site right after Add it: posts ${e1.status}/${e2.status}; DB ${JSON.stringify(rowE)}; notice "${eText}"`);
      if (soft(
        eText.includes(`Posts from ${elsewhere} were refused`),
        'MEDIUM',
        `A second site refused soon after Add it doesn't show in Settings (round 4, M1): posts ${e1.status}/${e2.status}, website_forms reads ${JSON.stringify({ refused_origin: rowE?.refused_origin, refused_count: rowE?.refused_count })}, notice "${eText}"`,
        pic5,
      )) check(`A second unlisted site right after Add it shows in Settings at once: "${eText.replace(/\s+/g, ' ').split('.')[0]}." (${rowE?.refused_count} posts)`, pic5);

      // Round 4 (L-4): a refused site that is on the list by now is no
      // news. www. in front of the listed site is the same site.
      await sql.query(`UPDATE website_forms SET refused_origin = $2, refused_count = 2, refused_at = now() WHERE account_id = $1`, [acct(), www]);
      await p.reload();
      await p.getByTestId('website-form-snippet').waitFor({ timeout: 15_000 });
      await p.waitForTimeout(500);
      const listedHidden = (await p.getByTestId('website-form-refused').count()) === 0;
      const picL4 = await snap(p, 'owner', 'settings-listed-site-no-notice', `A refused note for ${www.replace(`:${port}`, ':PORT')} while ${bare.replace(`:${port}`, ':PORT')} is listed: no notice`);
      if (soft(listedHidden, 'LOW', `Settings warns about a site that is on the list (refused ${www}, listed ${bare})`, picL4)) check('A refused note for a site already on the list (www. in front of the listed one) shows no notice', picL4);

      // Round 4 (L-6): a full list (20 sites) says so, for Save and for Add it.
      const many = Array.from({ length: 21 }, (_, i) => `https://site${i + 1}-r3.example`);
      await p.getByTestId('website-form-origins').fill([bare, ...many.slice(0, 20)].join('\n'));
      await p.getByTestId('website-form-save').click();
      const fullSave = await p.getByText(EN_SET.listFull).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const rowFull = await formRow(acct());
      const picL6a = await snap(p, 'owner', 'settings-list-full-save', `Save with 21 sites: "${fullSave ? EN_SET.listFull : 'no toast'}"`);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = $3, refused_count = 1, refused_at = now() WHERE account_id = $1`, [acct(), [bare, ...many.slice(0, 19)], elsewhere]);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 });
      await p.waitForTimeout(500);
      await p.getByTestId('website-form-refused-add').click();
      const fullAdd = await p.getByText(EN_SET.listFull).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const rowFull2 = await formRow(acct());
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const picL6b = await snap(p, 'owner', 'settings-list-full-add', `Add it with 20 sites listed: "${fullAdd ? EN_SET.listFull : 'no toast'}"`);
      note(`List full: Save with 21 → toast ${fullSave}, list ${rowFull?.allowed_origins.length}; Add it with 20 → toast ${fullAdd}, list ${rowFull2?.allowed_origins.length}`);
      if (soft(fullSave && same(rowFull?.allowed_origins, [bare]), 'LOW', `Save with 21 sites: toast ${fullSave}, list ${JSON.stringify(rowFull?.allowed_origins)}`, picL6a) &&
        soft(fullAdd && rowFull2?.allowed_origins.length === 20 && rowFull2?.refused_origin === elsewhere, 'LOW', `Add it with 20 sites: toast ${fullAdd}, row ${JSON.stringify(rowFull2)}`, picL6b)) check(`A full list says "${EN_SET.listFull}" both on Save with 21 sites and on Add it with 20 listed; nothing changes`, picL6b);
      // Back to the one site for the tests below.
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = NULL, refused_count = 0, refused_at = NULL WHERE account_id = $1`, [acct(), [bare]]);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 2. empty list and Dismiss (account B)

describe('form off, Dismiss, www listed (account B)', () => {
  it('owner B (laptop, dark): with no site every post is refused and Settings says so; Dismiss hides the notice; with only www listed the bare site works', async () => {
    const p = await newPage(solo);
    await step('account B', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      await p.getByTestId('website-form-card').waitFor({ timeout: 20_000 });
      const text = await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => /wf_[0-9a-f]{32}/.test(t));
      keyB = text.match(/wf_[0-9a-f]{32}/)![0];
      const v = await newPage(null, { phone: true, scheme: 'light' });
      await v.goto(`${www}/b`);
      const said = await sendSnippet(v, { name: 'R3 B Visitor', phone: '98443 00080', message: 'Is this on?' });
      const picV = await snap(v, 'visitor', 'b-form-off', `Phone: account B's form (no site listed) at www: "${said}"`);
      const s1 = (await postForm(keyB, bare, { name: 'R3 B Two', phone: '9844300081' })).status;
      const s2 = (await postForm(keyB, null, { name: 'R3 B NoOrigin', phone: '9844300082' })).status;
      const s3 = (await postForm(keyB, 'https://example.org', { name: 'R3 B Three', phone: '9844300083' })).status;
      const saved = await countOf(`SELECT count(*) n FROM contacts WHERE account_id = $1`, [solo.accountId]);
      if (soft(said === FAILED && s1 === 403 && s2 === 403 && s3 === 403 && saved === 0, 'HIGH', `With an empty list a post got through (form "${said}", ${s1}/${s2}/${s3}, contacts ${saved})`, picV)) check(`Empty site list = form off: the visitor's form says "${said}"; posts from the bare site, with no Origin and from another site all get 403; nothing saved`, picV);
      await poll(() => formRow(solo.accountId), (r) => !!r?.refused_origin);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 }).catch(() => {});
      const off = await p.getByTestId('website-form-off').innerText().catch(() => '');
      const nText = (await p.getByTestId('website-form-refused').innerText().catch(() => '')).replace(/\s+/g, ' ');
      await p.getByTestId('website-form-card').scrollIntoViewIfNeeded();
      const pic1 = await snap(p, 'solo', 'b-off-and-refused', `Settings with no site: off notice and "${nText.split('.')[0]}"`);
      if (soft(off !== '' && /Posts from http/.test(nText), 'MEDIUM', `With no site, Settings shows off "${off}" and refused "${nText}"`, pic1)) check(`With no site listed Settings shows both "The form is off…" and "${nText.split('.')[0]}." (the site the visitor used)`, pic1);
      note(`Account B notice: "${nText}" (4 posts refused: www, bare, none, example.org)`);

      await p.getByTestId('website-form-refused-dismiss').click();
      const gone = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000)) === 0;
      const toast = await p.getByText(EN_SET.refusedDismissed).first().isVisible().catch(() => false);
      await p.reload();
      await p.getByTestId('website-form-snippet').waitFor({ timeout: 15_000 });
      await p.waitForTimeout(500);
      const after = await p.getByTestId('website-form-refused').count();
      const offStill = await p.getByTestId('website-form-off').count();
      const row = await formRow(solo.accountId);
      const pic2 = await snap(p, 'solo', 'b-dismissed', 'After Dismiss and a reload: no refused-site notice; the form is still off (no site)');
      if (soft(gone && after === 0 && offStill === 1 && same(row?.allowed_origins, []), 'MEDIUM', `Dismiss: notice gone ${gone}, after reload ${after}, off notice ${offStill}, list ${JSON.stringify(row?.allowed_origins)}`, pic2)) check(`Dismiss hides the notice (toast "${toast ? EN_SET.refusedDismissed : '—'}"), it stays hidden after a reload, the list stays empty and the off notice stays`, pic2);

      // Round 4 (M1): Dismiss holds nothing back: another site refused
      // right after shows at once.
      const sE = (await postForm(keyB, elsewhere, { name: 'R3 B Elsewhere', phone: '9844300085' })).status;
      const rowE = await poll(() => formRow(solo.accountId), (r) => r?.refused_origin === elsewhere, 8000);
      await p.reload();
      const eNotice = p.getByTestId('website-form-refused');
      await eNotice.waitFor({ timeout: 15_000 }).catch(() => {});
      const eText = (await eNotice.innerText().catch(() => '')).replace(/\s+/g, ' ');
      await p.getByTestId('website-form-card').scrollIntoViewIfNeeded();
      const picE = await snap(p, 'solo', 'b-after-dismiss-new-site', `A post from another site right after Dismiss (${sE}): "${eText.split('.')[0]}"`);
      note(`Account B, another site right after Dismiss: ${sE}; DB ${JSON.stringify(rowE)}; notice "${eText}"`);
      if (soft(sE === 403 && eText.includes(`Posts from ${elsewhere} were refused`), 'MEDIUM', `Another site refused right after Dismiss doesn't show (round 4, M1): ${sE}, DB ${JSON.stringify(rowE)}, notice "${eText}"`, picE)) check(`Right after Dismiss, a post from another site (${sE}) shows at once: "${eText.split('.')[0]}."`, picE);
      await p.getByTestId('website-form-refused-dismiss').click();
      await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000);

      // Only www listed: the bare address works.
      await p.getByTestId('website-form-origins').fill(www);
      await p.getByTestId('website-form-save').click();
      await poll(() => formRow(solo.accountId), (r) => (r?.allowed_origins.length ?? 0) > 0);
      await sleep(5500);
      await v.goto(`${bare}/b`);
      const said2 = await sendSnippet(v, { name: 'R3 B Bare', phone: '98443 00084', message: 'Now?' });
      const picV2 = await snap(v, 'visitor', 'b-bare-works', `Phone: only www listed, the form at the bare site: "${said2}"`);
      await v.context().close();
      const c = await poll(() => contactByPhone('919844300084', solo.accountId), (x) => !!x, 6000);
      if (soft(said2 === THANKS && c?.lead_source === 'website', 'HIGH', `Only www listed: the bare site is refused ("${said2}")`, picV2)) check(`Only ${www.replace(`:${port}`, ':PORT')} listed: the form at the bare site works ("${said2}")`, picV2);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 3. the snippet's own error words

describe("the snippet's error words", () => {
  it('visitor on a phone: a bad number and a bad email say what to fix, in English and in the Spanish snippet', async () => {
    const v = await newPage(null, { phone: true, scheme: 'dark' });
    await step('snippet errors', v, async () => {
      await v.goto(`${bare}/`);
      const ph = await sendSnippet(v, { name: 'R3 Typo', phone: '98-11' });
      const pic1 = await snap(v, 'visitor', 'bad-phone', `Phone: number "98-11" → "${ph}"`);
      const em = await sendSnippet(v, { name: 'R3 Typo', phone: '98443 00070', email: 'tanvi@gmail' });
      const pic2 = await snap(v, 'visitor', 'bad-email', `Phone: email "tanvi@gmail" → "${em}"`);
      // An email the browser itself refuses ("tanvi.gmail.com") never reaches us: the browser says so.
      await v.getByPlaceholder('Email').fill('tanvi.gmail.com');
      await v.getByRole('button', { name: 'Send' }).click();
      const native = await v.getByPlaceholder('Email').evaluate((el) => (el as HTMLInputElement).validationMessage);
      note(`Snippet: "98-11" → "${ph}"; "tanvi@gmail" → "${em}"; "tanvi.gmail.com" stopped by the browser: "${native}"`);
      const none = !(await contactByPhone('919844300070'));
      if (soft(ph === BAD_PHONE, 'MEDIUM', `A bad number shows "${ph}" (expected "${BAD_PHONE}")`, pic1)) check(`A bad number shows "${ph}"`, pic1);
      if (soft(em === BAD_EMAIL && none, 'MEDIUM', `A bad email shows "${em}" (expected "${BAD_EMAIL}"; saved: ${!none})`, pic2)) check(`A bad email the browser lets through ("tanvi@gmail") shows "${em}" and nothing is saved; one the browser refuses gets the browser's own message`, pic2);

      await v.goto(`${bare}/es`);
      const L = ES_LS.snippet;
      const phEs = await sendSnippet(v, { name: 'R3 Error', phone: '12' }, L);
      const emEs = await sendSnippet(v, { name: 'R3 Error', phone: '98443 00071', email: 'ana@correo' }, L);
      const pic3 = await snap(v, 'visitor', 'es-errors', `Phone, the Spanish snippet: bad number "${phEs}", bad email "${emEs}"`);
      const side = await sidewaysOverflow(v);
      if (soft(phEs === L.badPhone && emEs === L.badEmail, 'MEDIUM', `Spanish snippet errors: "${phEs}" / "${emEs}" (expected "${L.badPhone}" / "${L.badEmail}")`, pic3)) check(`The Spanish snippet says "${phEs}" for a bad number and "${emEs}" for a bad email`, pic3);
      note(`Visitor page sideways on a phone: ${JSON.stringify(side)}`);
    });
    await v.context().close();
  }, T);
});

// ---------------------------------------------------------------- 4. new and known people

describe('new and known people on the website form', () => {
  it('a brand-new person: contact and card from Website, the message as a note, owner and admin told (not agent or viewer)', async () => {
    const v = await newPage(null, { scheme: 'light' });
    await step('new person', v, async () => {
      // Round 4 (L-7): past five website-lead notices an hour one summary
      // stands in for the rest; a plain notice is checked here.
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
      await v.goto(`${bare}/plans?utm_source=instagram&utm_campaign=r3-holi`);
      const said = await sendSnippet(v, { name: TANVI.name, phone: TANVI.phone, email: TANVI.email, message: TANVI.msg });
      const pic = await snap(v, 'visitor', 'new-person-sent', `A new person sends the form: "${said}"`);
      const c = await poll(() => contactByPhone(TANVI.wa), (x) => !!x);
      if (!soft(!!c, 'HIGH', 'The new website visitor was not saved', pic)) return;
      ids.tanvi = c!.id;
      const d = await poll(() => dealsOf(c!.id), (x) => x.length > 0);
      ids.tanviDeal = d[0]?.id ?? '';
      const told = await poll(() => websiteLeadsFor(c!.id), (x) => x.length >= 2);
      const n = await notesOf(c!.id);
      const ok =
        soft(said === THANKS && c!.lead_source === 'website' && c!.email === TANVI.email && d.length === 1 && d[0].lead_source === 'website', 'HIGH', `New person saved wrong: ${JSON.stringify({ said, c, d })}`, pic) &&
        soft(n.length === 1 && n[0] === `${en.LeadSource.form.notePrefix}\n${TANVI.msg}`, 'MEDIUM', `New person's note: ${JSON.stringify(n)}`, pic) &&
        soft(same(told, [people.owner.id, people.admin.id].sort()), 'MEDIUM', `New website lead told ${JSON.stringify(told.map((id) => Object.entries(people).find(([, x]) => x.id === id)?.[0]))} (expected owner and admin)`, pic);
      if (ok) check(`A brand-new person (${TANVI.name}) gets a contact and an Opportunity card from Website, the email kept, the message as a note "From the website form:\\n${TANVI.msg}"; owner and admin are told, agent and viewer aren't`, pic);
    });
    await v.context().close();
  }, T);

  it('a known person with an open card posts 3 new messages: each a note, no card, nobody told; the 4th is refused (429) and the visitor is told something', async () => {
    const v = await newPage(null);
    await step('known person', v, async () => {
      const toldBefore = await countOf(`SELECT count(*) n FROM notifications WHERE account_id = $1 AND type = 'website_lead'`, [acct()]);
      const dealsBefore = (await dealsOf(ids.kavya)).length;
      await v.goto(`${bare}/`);
      const said: string[] = [];
      const msgs = ['R3 Do you have evening slots?', 'R3 Also, is the diet plan veg?', 'R3 And can my sister join too?'];
      for (const m of msgs) said.push(await sendSnippet(v, { name: 'Someone Typed This', phone: '98443 00001', message: m }));
      const pic1 = await snap(v, 'visitor', 'known-3-sent', `A known person (Kavya, open card) sends 3 messages: ${said.map((s) => `"${s}"`).join(', ')}`);
      // The 4th within the hour, watched on the wire.
      const answer = v.waitForResponse((r) => r.url().includes('/api/forms/') && r.request().method() === 'POST', { timeout: 15_000 });
      const said4 = await sendSnippet(v, { name: 'Someone Typed This', phone: '98443 00001', message: 'R3 Hello again, a 4th time' });
      const res4 = await answer;
      const body4 = await res4.text().catch(() => '');
      const pic2 = await snap(v, 'visitor', 'known-4th-refused', `The 4th post in the hour: HTTP ${res4.status()}, the form says "${said4}"`);
      await sleep(1200);
      const n = await notesOf(ids.kavya);
      const fromForm = n.filter((x) => x.startsWith(`${en.LeadSource.form.notePrefix}\n`));
      const toldAfter = await countOf(`SELECT count(*) n FROM notifications WHERE account_id = $1 AND type = 'website_lead'`, [acct()]);
      const dealsAfter = (await dealsOf(ids.kavya)).length;
      const c = await contactByPhone(KAVYA.wa);
      note(`Known person: answers ${JSON.stringify(said)}; 4th HTTP ${res4.status()} ${body4} retry-after ${res4.headers()['retry-after']} → "${said4}"; notes ${JSON.stringify(n)}; website_lead notifications ${toldBefore} → ${toldAfter}; cards ${dealsBefore} → ${dealsAfter}`);
      const ok =
        soft(said.every((s) => s === THANKS), 'HIGH', `A known person's posts 1-3 answered ${JSON.stringify(said)}`, pic1) &&
        soft(same(fromForm, msgs.map((m) => `${en.LeadSource.form.notePrefix}\n${m}`)), 'MEDIUM', `Known person's notes: ${JSON.stringify(n)}`, pic1) &&
        soft(toldAfter === toldBefore, 'HIGH', `A known person with an open card notified someone (${toldBefore} → ${toldAfter})`, pic1) &&
        soft(dealsAfter === dealsBefore && c?.name === KAVYA.name && c?.lead_source === 'whatsapp', 'MEDIUM', `Known person changed: cards ${dealsBefore}→${dealsAfter}, ${JSON.stringify(c)}`, pic1);
      if (ok) check(`A known person (${KAVYA.name}, WhatsApp, card open) sends 3 new messages from the site with another name typed: each "${THANKS}", each kept as a note starting "From the website form:", no new card, the name and source unchanged, nobody notified`, pic1);
      if (soft(res4.status() === 429 && fromForm.length === 3, 'HIGH', `The 4th post in an hour got ${res4.status()} (notes from the form: ${fromForm.length})`, pic2)) {
        check(`The 4th post within the hour is refused with 429 (${body4}, Retry-After ${res4.headers()['retry-after']}) and writes nothing`, pic2);
      }
      // Round 4 (L2): the snippet says the messages are in and to use
      // WhatsApp or try later; the 429 says why, without "new lead".
      const b4 = (() => { try { return JSON.parse(body4 || '{}') as { error?: string; reason?: string }; } catch { return {}; } })();
      if (soft(
        said4 === ALREADY && b4.reason === 'person' && !/lead/i.test(b4.error ?? ''),
        'LOW',
        `A known person's 4th post in an hour (round 4, L2): the form says "${said4}" (expected "${ALREADY}"), the 429 says ${body4}`,
        pic2,
      )) check(`The visitor is told: "${said4}" (the 429 says "${b4.error}", reason ${b4.reason})`, pic2);

      // What the coach sees: the notes in Kavya's panel; Activity lines by "Website form".
      const p = await newPage(people.owner);
      await p.goto(`${app()}/contacts`);
      await openContact(p, KAVYA.name);
      await sheet(p).getByRole('tab', { name: 'Notes' }).click();
      await sheet(p).getByText('R3 And can my sister join too?').first().waitFor({ timeout: 10_000 }).catch(() => {});
      const panel = await sheet(p).innerText();
      const pic3 = await snap(p, 'owner', 'known-notes', "Kavya's contact panel › Notes: the three website-form messages");
      const shown = (panel.match(/From the website form:/g) ?? []).length;
      if (soft(shown === 3 && msgs.every((m) => panel.includes(m)), 'MEDIUM', `Kavya's Notes tab shows ${shown} website-form notes`, pic3)) check('The contact panel › Notes shows each message under "From the website form:"', pic3);
      await p.goto(`${app()}/boards`);
      await openOppCard(p, ids.kavyaDeal);
      await p.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await poll(() => lineTexts(p), (l) => l.filter((x) => x === 'Website form added a note').length >= 3, 6000);
      const pic4 = await snap(p, 'owner', 'known-activity', "Kavya's card Activity: notes added by Website form");
      if (soft(lines.filter((x) => x === 'Website form added a note').length === 3, 'LOW', `Kavya's card Activity: ${JSON.stringify(lines)}`, pic4)) check('Kavya\'s card Activity shows "Website form added a note" for each message', pic4);
      // The owner's bell: still no website lead for Kavya.
      await p.goto(`${app()}/notifications`);
      await settle(p);
      const bell = await p.locator('main').innerText();
      const pic5 = await snap(p, 'owner', 'notifications', 'Owner › Notifications: Tanvi is there, Kavya is not');
      if (soft(bell.includes(`New website lead: ${TANVI.name}`) && !bell.includes(`New website lead: ${KAVYA.name}`), 'MEDIUM', `Owner's Notifications: Tanvi ${bell.includes(TANVI.name)}, Kavya ${bell.includes(`New website lead: ${KAVYA.name}`)}`, pic5)) check(`Owner's Notifications shows "New website lead: ${TANVI.name}" and nothing for ${KAVYA.name}`, pic5);
      await p.context().close();
    });
    await v.context().close();
  }, T);

  it('a known person with no card: a Website card opens (the contact stays Imported) and owner and admin are told', async () => {
    await step('known, no card', null, async () => {
      // Round 4 (L-7): past five website-lead notices an hour one summary
      // stands in for the rest; a plain notice is checked here.
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
      const r = await postForm(keyA, www, { name: 'R3 Imran typed', phone: '9844300010', message: 'R3 Saw your site, keen to start' });
      const d = await poll(() => dealsOf(ids.imran), (x) => x.length > 0);
      const told = await poll(() => websiteLeadsFor(ids.imran), (x) => x.length >= 2);
      const c = await contactByPhone(IMRAN.wa);
      ids.imranDeal = d[0]?.id ?? '';
      if (soft(r.status === 200 && d.length === 1 && d[0].lead_source === 'website' && c?.lead_source === 'import' && c?.name === IMRAN.name, 'HIGH', `Known person with no card: ${r.status}, cards ${JSON.stringify(d)}, contact ${JSON.stringify(c)}`) &&
        soft(same(told, [people.owner.id, people.admin.id].sort()), 'MEDIUM', `Known person's new card told ${told.length} people`)) check(`A known person with no card (${IMRAN.name}, Imported) sends the form: a new Opportunity card from Website, the contact keeps Imported and its name, and owner and admin are told (a card opened)`);
    });
  }, T);

  it('round 4 (L-7): past five website-lead notices in an hour, owner and admin get one summary that counts the rest; it opens the board filtered to Website', async () => {
    const p = await newPage(people.owner);
    await step('summary notice', p, async () => {
      const summaries = () =>
        sql
          .query(`SELECT user_id, title, contact_id FROM notifications WHERE account_id = $1 AND type = 'website_lead_summary' ORDER BY user_id`, [acct()])
          .then((r) => r.rows as { user_id: string; title: string; contact_id: string | null }[]);
      // Five notices already this hour (set here, so the test doesn't depend on the run's order).
      await sql.query(`UPDATE website_forms SET notice_count = 5, notice_hour_started_at = now() WHERE account_id = $1`, [acct()]);
      const six = await postForm(keyA, bare, { name: 'R3 Sixth Lead', phone: '9844300020', message: 'R3 the sixth this hour' });
      const sixC = await poll(() => contactByPhone('919844300020'), (x) => !!x);
      const first = await poll(summaries, (r) => r.length >= 2);
      const seven = await postForm(keyA, bare, { name: 'R3 Seventh Lead', phone: '9844300021' });
      const sevenC = await poll(() => contactByPhone('919844300021'), (x) => !!x);
      const second = await poll(summaries, (r) => r.length >= 2 && r.every((x) => x.title === '2'));
      await sleep(800);
      const plain = (await websiteLeadsFor(sixC?.id ?? '00000000-0000-0000-0000-000000000000')).length + (await websiteLeadsFor(sevenC?.id ?? '00000000-0000-0000-0000-000000000000')).length;
      const want = [people.owner.id, people.admin.id].sort();
      note(`Summary notice: posts ${six.status}/${seven.status}; after the 6th ${JSON.stringify(first.map((x) => x.title))}, after the 7th ${JSON.stringify(second.map((x) => x.title))}; plain notices for them ${plain}`);
      const title = en.Notifications.websiteLeadsSummaryTitle.replace(/\{count, plural, one \{# more website lead\} other \{# more website leads\}\}/, '2 more website leads');
      await p.goto(`${app()}/notifications`);
      const item = p.getByText(title, { exact: true }).first();
      const shown = await item.waitFor({ timeout: 20_000 }).then(() => true, () => false);
      const body = await p.locator('main').innerText();
      const pic1 = await snap(p, 'owner', 'notifications-summary', `Owner › Notifications: "${title}"`);
      const ptr = await notPointer(p, 'main');
      let opened = '';
      if (shown) {
        await item.click();
        await p.waitForURL(/\/boards\?source=website/, { timeout: 15_000 }).catch(() => {});
        opened = p.url().replace(app(), '');
      }
      const pic2 = await snap(p, 'owner', 'notifications-summary-opened', `The summary opened ${opened}`);
      if (soft(
        six.status === 200 && seven.status === 200 && same(first.map((x) => x.user_id).sort(), want) && first.every((x) => x.contact_id === null) && second.length === 2 && second.every((x) => x.title === '2') && plain === 0,
        'MEDIUM',
        `Past five website-lead notices an hour (round 4, L-7): posts ${six.status}/${seven.status}, summaries ${JSON.stringify(second)}, plain notices for the 6th and 7th ${plain}`,
        pic1,
      ) &&
        soft(shown && body.includes(en.Notifications.websiteLeadsSummaryBody) && /\/boards\?source=website/.test(opened) && ptr.length === 0, 'MEDIUM', `The summary on Notifications: shown ${shown}, opened "${opened}", no hand cursor: ${ptr.join('; ')}`, pic2)) check(`The 6th and 7th website leads in an hour send no notice each: owner and admin get one "${title}" (the 6th made it, the 7th raised the count), which opens the board filtered to Website`, pic1);
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 5. a new form code

describe('a new form code', () => {
  it('owner makes a new code: the old key stops at once (script and old snippet), the new snippet works', async () => {
    const p = await newPage(people.owner);
    await step('rotate', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      const card = p.getByTestId('website-form-card');
      await card.waitFor({ timeout: 20_000 });
      await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => t.includes(keyA));
      // A good post first, so the old key is fresh in the server's memory.
      const warm = (await postForm(keyA, bare, { name: 'R3 Warm', phone: '9844300060' })).status;
      await card.getByRole('button', { name: EN_SET.rotate }).click();
      await card.getByText(EN_SET.rotateConfirm).waitFor({ timeout: 8000 });
      const pic1 = await snap(p, 'owner', 'rotate-confirm', 'Make a new form code: the warning before it');
      await card.getByRole('button', { name: EN_SET.rotateYes }).click();
      const next = await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => !t.includes(keyA) && /wf_[0-9a-f]{32}/.test(t));
      oldKeyA = keyA;
      keyA = next.match(/wf_[0-9a-f]{32}/)![0];
      const oldNow = (await postForm(oldKeyA, bare, { name: 'R3 Old Key', phone: '9844300061', message: 'R3 old key' })).status;
      const v = await newPage(null, { scheme: 'light' });
      await v.goto(`${bare}/old`);
      const saidOld = await sendSnippet(v, { name: 'R3 Old Snippet', phone: '98443 00062' });
      const picOld = await snap(v, 'visitor', 'old-code', `The site still on the old code: "${saidOld}"`);
      await v.goto(`${bare}/`);
      const saidNew = await sendSnippet(v, { name: 'R3 New Snippet', phone: '98443 00063' });
      const picNew = await snap(v, 'visitor', 'new-code', `The site with the new code: "${saidNew}"`);
      await v.context().close();
      const rowNow = await formRow(acct());
      note(`Rotation: warm ${warm}; old key straight after ${oldNow}; old snippet "${saidOld}"; new "${saidNew}"; list ${JSON.stringify(rowNow?.allowed_origins)}`);
      const old0 = !(await contactByPhone('919844300061')) && !(await contactByPhone('919844300062'));
      const newC = await poll(() => contactByPhone('919844300063'), (x) => !!x, 6000);
      if (soft(oldNow === 404 && saidOld === FAILED && old0, 'HIGH', `The old code still works after a new one (${oldNow}, "${saidOld}", saved ${!old0})`, picOld)) check(`After "Make new code" the old key answers ${oldNow} at once (its copy was fresh) and the old snippet says "${saidOld}"; nothing saved`, picOld);
      if (soft(saidNew === THANKS && !!newC && same(rowNow?.allowed_origins, [bare]), 'HIGH', `The new code: "${saidNew}", saved ${!!newC}, list ${JSON.stringify(rowNow?.allowed_origins)}`, picNew)) check(`The new code works at once ("${saidNew}") and the site list is kept`, picNew);
      void pic1;
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 6. Dashboard tile

describe('Dashboard "Leads by source"', () => {
  /** Leads/won per source for the account's Opportunity cards that came in during the last `days` days (India midnight). */
  async function expectedAll(days: number) {
    const rows = (
      await sql.query(`SELECT d.lead_source, d.status, d.created_at FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE p.account_id = $1 AND p.is_enquiries`, [acct()])
    ).rows as { lead_source: string; status: string; created_at: Date }[];
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - (days - 1) * 86_400_000 - 5.5 * 3600_000;
    const m: Record<string, { l: number; w: number }> = {};
    for (const d of rows) {
      if (new Date(d.created_at).getTime() < start) continue;
      m[d.lead_source] ??= { l: 0, w: 0 };
      m[d.lead_source].l += 1;
      if (d.status === 'won') m[d.lead_source].w += 1;
    }
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, `${v.l}/${v.w}`]).sort());
  }

  it('owner (laptop, dark): every part of a row opens the filtered board with the hand cursor; the numbers match; the tile and board notes agree', async () => {
    const p = await newPage(people.owner);
    await step('tile rows', p, async () => {
      await p.goto(`${app()}/dashboard?range=90`);
      await p.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
      await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
      const got = await tileRows(p);
      const want = await expectedAll(90);
      const tileNote = await p.getByTestId('lead-source-tile-note').innerText().catch(() => '');
      const pic1 = await snap(p, 'owner', 'tile-90', `Leads by source, 90 days: ${JSON.stringify(got)}`);
      if (soft(same(got, want), 'MEDIUM', `90-day tile ${JSON.stringify(got)} vs the account's cards ${JSON.stringify(want)}`, pic1)) check(`90-day tile matches every Opportunity card that came in (${JSON.stringify(got)}), all 8 sources listed`, pic1);
      note(`Tile 90 days: ${JSON.stringify(got)}; expected ${JSON.stringify(want)}`);

      // Where the pointer is a hand, at each part of the Website row
      // (once the opening screen has lifted).
      await p.locator('.pushup-splash').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
      const row = p.getByTestId('leads-by-source-website');
      const pts = await row.evaluate((r) => {
        const b = r.getBoundingClientRect();
        const cells = Array.from(r.querySelectorAll('[role="cell"]')).map((c) => c.getBoundingClientRect());
        const mid = (c: DOMRect) => ({ x: c.x + c.width / 2, y: b.y + b.height / 2 });
        return {
          name: { x: cells[0].x + 6, y: b.y + b.height / 2 },
          bar: mid(cells[1]),
          leads: mid(cells[2]),
          clients: mid(cells[3]),
          value: mid(cells[4]),
          gap: { x: (cells[1].right + cells[2].left) / 2, y: b.y + b.height / 2 },
          topEdge: { x: b.x + b.width * 0.55, y: b.y + 2 },
          rightPad: { x: b.right - 3, y: b.y + b.height / 2 },
        };
      });
      const cursors = await p.evaluate((points) => Object.fromEntries(Object.entries(points).map(([k, pt]) => {
        const el = document.elementFromPoint(pt.x, pt.y) as HTMLElement | null;
        return [k, el ? getComputedStyle(el).cursor : 'none'];
      })), pts);
      await p.mouse.move(pts.gap.x, pts.gap.y);
      const pic2 = await snap(p, 'owner', 'tile-row-hover', `Pointer over the gap in the Website row (cursor ${cursors.gap})`);
      note(`Tile Website row cursors: ${JSON.stringify(cursors)}`);
      if (soft(Object.values(cursors).every((c) => c === 'pointer'), 'LOW', `Not the hand cursor everywhere on a tile row: ${JSON.stringify(cursors)}`, pic2)) check(`The hand cursor shows on every part of a tile row (name, bar, numbers, gaps, edges): ${JSON.stringify(cursors)}`, pic2);

      const opened: Record<string, string> = {};
      for (const k of ['name', 'leads', 'clients', 'value', 'gap', 'topEdge', 'rightPad'] as const) {
        if (k !== 'name') {
          await p.goto(`${app()}/dashboard?range=90`);
          await p.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
          await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
          await p.waitForTimeout(200);
        }
        const pt = await p.getByTestId('leads-by-source-website').evaluate((r, key) => {
          const b = r.getBoundingClientRect();
          const cells = Array.from(r.querySelectorAll('[role="cell"]')).map((c) => c.getBoundingClientRect());
          const y = b.y + b.height / 2;
          switch (key) {
            case 'name': return { x: cells[0].x + 6, y };
            case 'leads': return { x: cells[2].x + cells[2].width / 2, y };
            case 'clients': return { x: cells[3].x + cells[3].width / 2, y };
            case 'value': return { x: cells[4].x + cells[4].width / 2, y };
            case 'gap': return { x: (cells[1].right + cells[2].left) / 2, y };
            case 'topEdge': return { x: b.x + b.width * 0.55, y: b.y + 2 };
            default: return { x: b.right - 3, y };
          }
        }, k);
        await p.mouse.click(pt.x, pt.y);
        const went = await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'website', { timeout: 8000 }).then(() => true, () => false);
        opened[k] = went ? 'opened' : `stayed at ${p.url().replace(app(), '')}`;
      }
      if (new URL(p.url()).pathname !== '/boards') await p.goto(`${app()}/boards?source=website`);
      await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 15_000 });
      await settle(p);
      const cards = await boardCards(p);
      const boardNote = await p.getByTestId('board-source-closed-note').innerText().catch(() => '');
      const pic3 = await snap(p, 'owner', 'tile-opened-board', `The Website row opened /boards?source=website: ${cards.length} cards; note "${boardNote}"`);
      note(`Tile row clicks: ${JSON.stringify(opened)}`);
      if (soft(Object.values(opened).every((x) => x === 'opened'), 'MEDIUM', `Some parts of a tile row don't open the board: ${JSON.stringify(opened)}`, pic3)) check(`Clicking the Website row on its name, numbers, value, the gap, the top edge and the right padding each opens /boards?source=website`, pic3);

      // The notes against the numbers: the tile counts Website leads that came in (90 d);
      // the board shows open cards and those closed within 30 days, whenever they came in.
      const web = (
        await sql.query(
          `SELECT d.id, d.status, d.closed_at, d.created_at FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE p.account_id = $1 AND p.is_enquiries AND d.lead_source = 'website'`,
          [acct()],
        )
      ).rows as { id: string; status: string; closed_at: Date | null; created_at: Date }[];
      const onBoard = web.filter((d) => d.status === 'open' || (d.closed_at && Date.now() - new Date(d.closed_at).getTime() < 30 * 86_400_000));
      const tileWeb = Number((got.website ?? '0/0').split('/')[0]);
      const closedOld = web.length - onBoard.length;
      const ok =
        soft(cards.length === onBoard.length && cards.every((c) => c.source === 'website'), 'MEDIUM', `The filtered board shows ${cards.length} cards (${JSON.stringify(cards.map((c) => c.source))}); open or closed within 30 days: ${onBoard.length}`, pic3) &&
        soft(tileNote === en.LeadSource.tile.noteBoard && boardNote === en.LeadSource.filter.closedNote.replace('{days}', '30'), 'LOW', `Tile note "${tileNote}" / board note "${boardNote}"`, pic3) &&
        soft(tileWeb - closedOld === cards.length, 'LOW', `Tile says ${tileWeb} Website leads, the board shows ${cards.length}; ${closedOld} closed over 30 days ago: the notes don't account for the difference`, pic3);
      if (ok) check(`The notes match the numbers: the tile counts ${tileWeb} Website leads in 90 days and says the board shows open cards and those closed in the last 30 days; the board shows ${cards.length} ("${boardNote}"), the difference being ${closedOld} card closed 45 days ago`, pic3);
    });
    await p.context().close();
  }, T);

  it('agent and viewer: the agent counts only its own cards; the viewer the same as the owner; the Spanish note fits on a phone', async () => {
    const a = await newPage(people.agent, { scheme: 'light' });
    await step('agent tile', a, async () => {
      await a.goto(`${app()}/boards`);
      await oppBoard(a).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
      await settle(a);
      const mine = (await boardCards(a)).map((c) => c.source);
      const want: Record<string, number> = {};
      for (const s of mine) want[s] = (want[s] ?? 0) + 1;
      await a.goto(`${app()}/dashboard?range=90`);
      await a.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
      await a.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
      const got = await tileRows(a);
      const gotLeads = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, Number(v.split('/')[0])]));
      const pic = await snap(a, 'agent', 'tile', `Agent's tile: ${JSON.stringify(got)} (its board: ${JSON.stringify(want)})`);
      if (soft(same(gotLeads, Object.fromEntries(Object.entries(want).sort())), 'HIGH', `Agent's tile ${JSON.stringify(gotLeads)} vs its board ${JSON.stringify(want)}`, pic)) check(`Agent's tile counts only the cards it can see: ${JSON.stringify(gotLeads)}`, pic);
    });
    await a.context().close();
    const v = await newPage(people.viewer, { phone: true, scheme: 'light' });
    await step('viewer tile', v, async () => {
      await v.goto(`${app()}/dashboard?range=90`);
      await v.getByTestId('leads-by-source-website').waitFor({ timeout: 20_000 });
      await v.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
      const got = await tileRows(v);
      const want = await expectedAll(90);
      const small = await smallTargets(v, '[data-testid="leads-by-source"]');
      const side = await sidewaysOverflow(v);
      const pic1 = await snap(v, 'viewer', 'phone-tile', `Viewer, phone, light: ${JSON.stringify(got)}`);
      await v.evaluate((txt) => {
        const n = document.querySelector('[data-testid="lead-source-tile-note"]');
        if (n) n.textContent = txt;
      }, ES_LS.tile.noteBoard);
      const esOver = await v.evaluate(() => {
        const n = document.querySelector<HTMLElement>('[data-testid="lead-source-tile-note"]');
        return { over: n ? n.scrollWidth - n.clientWidth : -1, doc: document.documentElement.scrollWidth - innerWidth };
      });
      const pic2 = await snap(v, 'viewer', 'phone-tile-es-note', 'Phone: the tile note in Spanish');
      // A tap on the numbers of the row opens the board.
      const box = (await v.getByTestId('leads-by-source-website').boundingBox())!;
      await v.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height / 2);
      const went = await v.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'website', { timeout: 8000 }).then(() => true, () => false);
      await oppBoard(v).locator('[data-card-id]').first().waitFor({ timeout: 15_000 }).catch(() => {});
      const pic3 = await snap(v, 'viewer', 'phone-tile-tap', `A tap on the Website row's numbers: ${went ? 'opened' : 'stayed'} ${v.url().replace(app(), '')}`);
      note(`Viewer phone tile: under 44px ${small.join('; ') || 'none'}; sideways ${JSON.stringify(side)}; Spanish note ${JSON.stringify(esOver)}`);
      if (soft(same(got, want), 'MEDIUM', `Viewer's tile ${JSON.stringify(got)} vs the account ${JSON.stringify(want)}`, pic1)) check('Viewer sees the same numbers as the owner', pic1);
      if (soft(small.length === 0 && side.document <= 1, 'LOW', `Phone tile: under 44px ${small.join('; ')}; sideways ${side.document}px`, pic1)) check('Phone: every tile row is at least 44px tall and nothing scrolls sideways', pic1);
      if (soft(esOver.over <= 1 && esOver.doc <= 1, 'LOW', `Spanish tile note overflows (${JSON.stringify(esOver)})`, pic2)) check('Phone: the Spanish tile note wraps inside the tile', pic2);
      if (soft(went, 'MEDIUM', `On a phone a tap on the tile row's numbers doesn't open the board`, pic3)) check('Phone: a tap on the row\'s numbers opens /boards?source=website', pic3);
    });
    await v.context().close();
  }, T);

  it('shimmer while the tile and the website form load, no loading words', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('shimmer', p, async () => {
      let hold = true;
      await p.route('**/api/data**', async (route) => {
        if (hold) await sleep(3000);
        await route.continue().catch(() => {});
      });
      await p.goto(`${app()}/dashboard?range=30`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1500);
      const busy = await p.locator('section[aria-busy="true"]', { hasText: 'Leads by source' }).count();
      const word1 = await visibleWord(p);
      const pic1 = await snap(p, 'owner', 'shimmer-dashboard', `Dashboard while its data is held back: Leads by source shimmer ${busy}, loading word ${word1 ?? 'none'}`);
      await p.goto(`${app()}/settings?tab=deals`, { waitUntil: 'domcontentloaded' });
      await p.getByTestId('website-form-card').waitFor({ timeout: 15_000 }).catch(() => {});
      await p.waitForTimeout(400);
      const sk = await p.getByTestId('website-form-card').locator('[data-slot="skeleton"], .animate-pulse').count();
      const word2 = await visibleWord(p);
      await p.getByTestId('website-form-card').scrollIntoViewIfNeeded().catch(() => {});
      const pic2 = await snap(p, 'owner', 'shimmer-website-form', `Settings › Website form while it loads: ${sk} shimmer blocks, loading word ${word2 ?? 'none'}`);
      hold = false;
      if (soft(busy === 1 && !word1, 'LOW', `Dashboard while loading: tile shimmer ${busy}, loading word "${word1}"`, pic1)) check('While data is held back the Leads by source tile shows its own shimmer rows and no loading words', pic1);
      if (soft(sk > 0 && !word2, 'LOW', `Website form while loading: ${sk} shimmer blocks, loading word "${word2}"`, pic2)) check(`While it loads the Website form card shows ${sk} shimmer blocks and no loading words`, pic2);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 7. Contacts and the filtered board

describe('Contacts and the filtered board after an edit', () => {
  it('owner (laptop, dark): the Contacts row follows a panel edit at once; ?source= works and survives a reload', async () => {
    const p = await newPage(people.owner);
    await step('contacts row', p, async () => {
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(MANAV.name).waitFor({ timeout: 20_000 });
      await openContact(p, MANAV.name);
      const bad = await notPointer(p, '[data-slot="sheet-content"] [data-testid="lead-source-field"]');
      await sheet(p).getByRole('button', { name: 'Change lead source' }).click();
      const badEd = await notPointer(p, '[data-testid="lead-source-editor"]');
      await editSource(p, 'Other', { note: 'R3 Saw the poster' });
      const behind = await poll(() => rowChip(p, MANAV.name), (t) => t === SRC.other, 3000);
      const field = (await sheet(p).getByTestId('lead-source-field').innerText()).replace(/\s+/g, ' ');
      const pic1 = await snap(p, 'owner', 'contacts-edit-open', `Manav changed to Other in the panel: the row behind reads "${behind}" (panel: "${field}")`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
      const after = await rowChip(p, MANAV.name);
      const pic2 = await snap(p, 'owner', 'contacts-row-updated', `Panel closed: Manav's row reads "${after}" with no reload`);
      const c = await contactByPhone(MANAV.phone.slice(1));
      const d = (await dealsOf(ids.manav))[0];
      if (soft(behind === SRC.other && after === SRC.other, 'LOW', `Contacts row after the panel edit: "${behind}" while open, "${after}" after closing (expected "${SRC.other}")`, pic2) &&
        soft(c?.lead_source === 'other' && d?.lead_source === 'manual', 'HIGH', `Edit saved contact ${c?.lead_source}, card ${d?.lead_source}`, pic2)) check(`Contacts panel edit (Added by hand → Other "R3 Saw the poster"): the row behind reads "${behind}" at once and after closing, no reload; the contact's card keeps its own source (Added by hand)`, pic1);
      soft(bad.length === 0 && badEd.length === 0, 'LOW', `Lead source field/editor without the hand cursor: ${[...bad, ...badEd].join('; ')}`, pic1);

      // The filter in the address.
      await p.getByTestId('lead-source-filter').first().click();
      await p.getByRole('option', { name: SRC.other, exact: true }).click();
      await poll(async () => new URL(p.url()).searchParams.get('source') ?? '', (s) => s === 'other', 5000);
      const chipsNow = () => contactsTable(p).locator('tr [data-lead-source]').evaluateAll((els) => els.map((e) => e.getAttribute('data-lead-source')));
      const rowsF = await poll(chipsNow, (r) => r.length > 0 && r.every((x) => x === 'other'), 6000);
      const url1 = new URL(p.url()).searchParams.get('source');
      await p.reload();
      await contactsTable(p).getByText(MANAV.name).waitFor({ timeout: 20_000 });
      await p.waitForTimeout(500);
      const rowsR = await contactsTable(p).locator('tr [data-lead-source]').evaluateAll((els) => els.map((e) => e.getAttribute('data-lead-source')));
      const btn = (await p.getByTestId('lead-source-filter').first().innerText()).replace(/\s+/g, ' ');
      const names = await contactsTable(p).innerText();
      const pic3 = await snap(p, 'owner', 'contacts-filter-reload', `Contacts ?source=other after a reload: ${rowsR.length} rows, filter "${btn}"`);
      if (soft(url1 === 'other' && rowsF.length > 0 && rowsF.every((s) => s === 'other') && rowsR.length === rowsF.length && rowsR.every((s) => s === 'other') && names.includes(MANAV.name) && names.includes(OJAS.name) && btn.includes(SRC.other), 'MEDIUM', `Contacts filter: url ${url1}; before reload ${JSON.stringify(rowsF)}, after ${JSON.stringify(rowsR)}, button "${btn}"`, pic3)) check(`Contacts: picking Other puts ?source=other in the address; only Other rows (${rowsR.length}: Ojas and now Manav); a reload keeps the filter and the button reads "${btn}"`, pic3);
    });
    await p.context().close();
  }, T);

  it('owner on a phone (dark): editing a card on the board filtered to Meta ad keeps the sheet open with the "no longer from" line; Activity shows it; closing drops the card', async () => {
    const p = await newPage(people.owner, { phone: true });
    await step('filtered board edit', p, async () => {
      await p.goto(`${app()}/boards?source=meta_ad`);
      await openOppCard(p, ids.meeraDeal);
      const sh = p.getByTestId('enquiry-detail');
      await sh.getByRole('button', { name: 'Change lead source' }).click();
      await p.getByTestId('lead-source-editor').waitFor({ timeout: 10_000 });
      // Round 4: measured once the popover's zoom-in has ended (mid-zoom a
      // 44px control reads 42px; the round-3 run measured it then).
      await animationsDone(p);
      const edSmall = await smallTargets(p, '[data-testid="lead-source-editor"]');
      await editSource(p, 'Other', { note: 'R3 Met at the expo' });
      await poll(async () => (await sql.query(`SELECT lead_source FROM deals WHERE id = $1`, [ids.meeraDeal])).rows[0].lead_source as string, (s) => s === 'other');
      await p.waitForTimeout(700);
      const open = await sh.isVisible().catch(() => false);
      const line = await poll(() => sh.getByTestId('enquiry-outside-filter').innerText().catch(() => ''), (t) => t !== '', 6000);
      const side = await sidewaysOverflow(p);
      const tabSmall = await smallTargets(p, '[data-testid="enquiry-detail"] [role="tab"]');
      const pic1 = await snap(p, 'owner', 'phone-filtered-edit', `Phone: Meera's card changed to Other on the Meta ad board: sheet open ${open}, "${line}"`);
      const want = en.LeadSource.filter.noLongerMatches.replace('{source}', SRC.meta_ad);
      if (soft(open && line === want, 'MEDIUM', `After the edit on a filtered board: sheet open ${open}, line "${line}" (expected "${want}")`, pic1)) check(`On the board filtered to Meta ad the sheet stays open after the change and says "${line}"`, pic1);
      soft(edSmall.length === 0 && tabSmall.length === 0, 'LOW', `Phone: editor or sheet tabs under 44px: ${[...edSmall, ...tabSmall].join('; ')}`, pic1);
      soft(side.document <= 1, 'MEDIUM', `The filtered board with the sheet scrolls sideways on a phone (${JSON.stringify(side)})`, pic1);
      // Spanish line in place.
      const es1 = await p.evaluate((txt) => {
        const el = document.querySelector<HTMLElement>('[data-testid="enquiry-outside-filter"]');
        if (!el) return -1;
        el.textContent = txt;
        return Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth);
      }, ES_LS.filter.noLongerMatches.replace('{source}', ES_LS.sources.meta_ad));
      const pic2 = await snap(p, 'owner', 'phone-filtered-edit-es', 'Phone: the "no longer from" line in Spanish');
      if (soft(es1 <= 1, 'LOW', `The Spanish "no longer from" line overflows by ${es1}px`, pic2)) check('Phone: the Spanish "no longer from" line wraps inside the sheet', pic2);

      await sh.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await poll(() => lineTexts(p), (l) => l.some((x) => x.includes('lead source')), 6000);
      const pic3 = await snap(p, 'owner', 'phone-filtered-activity', "Phone: Meera's card Activity after the change");
      const hit = lines.find((x) => x.startsWith(NAMES.owner) && x.includes('changed the lead source from Meta ad to Other'));
      if (soft(!!hit, 'MEDIUM', `Activity after the edit: ${JSON.stringify(lines)}`, pic3)) check(`Activity reads "${hit}"`, pic3);
      await p.keyboard.press('Escape');
      const left = await poll(() => oppBoard(p).locator(`[data-card-id="${ids.meeraDeal}"]`).count(), (n) => n === 0, 6000);
      const pic4 = await snap(p, 'owner', 'phone-filtered-closed', `Sheet closed: Meera's card ${left === 0 ? 'left' : 'is still on'} the Meta ad board`);
      if (soft(left === 0, 'LOW', 'After closing the sheet the card still shows on the board filtered to its old source', pic4)) check('Closing the sheet drops the card from the board filtered to Meta ad', pic4);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 8. round-2 regression

describe('round 2, a quick pass', () => {
  it('chips for every source (board and Contacts); first source kept, the channel on new cards; Add contact, CSV import, the public API; Website form in Activity', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('Add contact, a Meta ad message, CSV import', p, async () => {
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(LEENA.name).waitFor({ timeout: 20_000 });
      await settle(p);
      await p.getByRole('button', { name: 'Add Contact' }).first().click();
      const form = p.getByRole('dialog').filter({ hasText: 'Add Contact' });
      await form.waitFor({ timeout: 10_000 });
      await form.getByPlaceholder('Jane Doe').fill(HARI.name);
      await form.getByPlaceholder('+1234567890').fill(HARI.phone);
      await form.getByPlaceholder('+1234567890').blur();
      await p.waitForTimeout(600);
      await form.getByRole('button', { name: 'Create', exact: true }).click();
      const hari = await poll(() => contactByPhone(HARI.wa), (x) => !!x, 10_000);
      const st = await waMessage(HARI.wa, HARI.name, 'R3 Saw your ad!', { id: '1203330099', headline: 'R3 Summer cut' });
      const hd = await poll(() => (hari ? dealsOf(hari.id) : Promise.resolve([])), (x) => x.length > 0);
      const hari2 = await contactByPhone(HARI.wa);
      if (soft(hari?.lead_source === 'manual' && st === 200 && hd[0]?.lead_source === 'meta_ad' && hari2?.lead_source === 'manual', 'MEDIUM', `Add contact → ${hari?.lead_source}; ad message ${st} → card ${hd[0]?.lead_source}, contact ${hari2?.lead_source}`)) check(`Add Contact gives "Added by hand"; when ${HARI.name} then messages from a Meta ad, the new card is Meta ad and the contact keeps "Added by hand"`);
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(HARI.name).waitFor({ timeout: 20_000 });
      await p.getByRole('button', { name: 'Import', exact: true }).click();
      const modal = p.getByRole('dialog');
      await modal.locator('input[type="file"]').setInputFiles({
        name: 'r3.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`phone,name\n${ISHA.phone},${ISHA.name}\n${KAVYA.phone},Kavya Again\n`),
      });
      await modal.getByRole('button', { name: /^Import \d+ contact/ }).click();
      await modal.getByText('Import complete').waitFor({ timeout: 20_000 });
      const pic = await snap(p, 'owner', 'import-complete', 'CSV import (one new, one already known) complete');
      await modal.getByRole('button', { name: 'Close' }).first().click();
      const isha = await poll(() => contactByPhone(ISHA.wa), (x) => !!x);
      const kav = await contactByPhone(KAVYA.wa);
      if (soft(isha?.lead_source === 'import' && kav?.lead_source === 'whatsapp' && kav?.name === KAVYA.name, 'MEDIUM', `Import: Isha ${isha?.lead_source}; Kavya ${kav?.lead_source} "${kav?.name}"`, pic)) check('CSV import: the new row is "Imported"; Kavya (already known) is skipped and keeps WhatsApp and her name', pic);
    });

    await step('chips', p, async () => {
      await p.goto(`${app()}/boards`);
      await oppBoard(p).locator(`[data-card-id="${ids.leenaDeal}"]`).waitFor({ timeout: 20_000 });
      await settle(p);
      const cards = await boardCards(p);
      const db = (await sql.query(`SELECT d.id, d.lead_source FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE p.account_id = $1 AND p.is_enquiries`, [acct()])).rows as { id: string; lead_source: string }[];
      const wrong = cards.filter((c) => {
        const d = db.find((x) => x.id === c.id);
        return !d || d.lead_source !== c.source || c.label !== SRC[c.source];
      });
      const seen = [...new Set(cards.map((c) => c.source))].sort();
      const pic1 = await snap(p, 'owner', 'board-chips', `Opportunity board (light): chips ${seen.join(', ')}`);
      const ptr = await notPointer(p, '[data-testid="opportunity-board"] [data-testid="lead-source-filter"]');
      if (soft(wrong.length === 0 && seen.length >= 8, 'MEDIUM', `Board chips: ${seen.length} sources seen (${seen.join(', ')}); wrong ${JSON.stringify(wrong.slice(0, 4))}`, pic1)) check(`Opportunity board: every card's chip matches its source with its own words; all 8 sources show (${seen.map((s) => SRC[s]).join(', ')})`, pic1);
      soft(ptr.length === 0, 'LOW', `Board filter without the hand cursor: ${ptr.join('; ')}`, pic1);
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(LEENA.name).waitFor({ timeout: 20_000 });
      const want: Record<string, string> = { [HARI.name]: 'manual', [ISHA.name]: 'import', [KAVYA.name]: 'whatsapp', [MEERA.name]: 'meta_ad', [LEENA.name]: 'meta_lead_form', [ROHAN.name]: 'referral', [ISHAAN.name]: 'import', [WEBNOW.name]: 'website', [OJAS.name]: 'other', [IMRAN.name]: 'import' };
      const got: Record<string, string> = {};
      for (const n of Object.keys(want)) got[n] = await rowChip(p, n);
      const pic2 = await snap(p, 'owner', 'contacts-chips', 'Contacts (light): a chip on every row');
      const bad = Object.entries(want).filter(([n, s]) => got[n] !== SRC[s]);
      if (soft(bad.length === 0, 'MEDIUM', `Contacts chips: ${JSON.stringify(bad.map(([n]) => `${n}=${got[n]}`))}`, pic2)) check('Contacts: each row carries its first source (Kavya stays WhatsApp after the form; Imran stays Imported after his Website card)', pic2);
    });

    await step('public API', null, async () => {
      const a = await api({ phone: '+919844300050', name: 'R3 Api Default' });
      const b = await api({ phone: '+919844300051', name: 'R3 Api Ref', lead_source: 'referral', lead_source_detail: { note: 'R3 api' } });
      const c = await api({ phone: KAVYA.phone, lead_source: 'import' });
      const d = await api({ phone: '+919844300052', lead_source: 'nope' });
      note(`API: default ${a.status} ${a.source}; referral ${b.status} ${b.source}; existing ${c.status} ${c.source}; unknown ${d.status}`);
      if (soft(a.status === 201 && a.source === 'other' && b.status === 201 && b.source === 'referral' && c.source === 'whatsapp' && d.status === 400, 'MEDIUM', `Public API: ${JSON.stringify({ a, b, c, d })}`)) check(`Public API: no source → "Other"; "referral" kept; an existing contact keeps WhatsApp; an unknown source → 400`);
    });

    await step('Website form in Activity', p, async () => {
      await p.goto(`${app()}/boards?source=website`);
      await openOppCard(p, ids.tanviDeal);
      await p.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await lineTexts(p);
      const pic = await snap(p, 'owner', 'activity-website-form', `Tanvi's card Activity: ${lines.slice(0, 3).join(' | ')}`);
      if (soft(lines.includes('Website form created the card from the website form') && !lines.some((x) => x.startsWith('System')), 'MEDIUM', `Tanvi's Activity: ${JSON.stringify(lines)}`, pic)) check('The website-form card\'s Activity reads "Website form created the card from the website form" (no "System")', pic);
    });
    await p.context().close();
  }, T);

  it('viewer: chips and no edit button on the card sheet or the contact panel; no sideways scroll on a phone', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await step('viewer', p, async () => {
      await p.goto(`${app()}/boards?source=website`);
      await openOppCard(p, ids.tanviDeal);
      const chip = await p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText().catch(() => '');
      const b1 = await p.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).count();
      const side1 = await sidewaysOverflow(p);
      const pic1 = await snap(p, 'viewer', 'phone-sheet', `Viewer, phone: Tanvi's card sheet, "${chip.replace(/\s+/g, ' ').slice(0, 60)}", Change buttons ${b1}`);
      await p.goto(`${app()}/contacts`);
      await openContact(p, TANVI.name);
      const b2 = await sheet(p).getByRole('button', { name: 'Change lead source' }).count();
      const side2 = await sidewaysOverflow(p);
      const pic2 = await snap(p, 'viewer', 'phone-contact', `Viewer, phone: Tanvi's contact panel, Change buttons ${b2}`);
      if (soft(b1 === 0 && b2 === 0 && chip.includes('Website'), 'HIGH', `Viewer sees ${b1}/${b2} Change lead source buttons (chip "${chip}")`, pic1)) check('Viewer sees the Website chip but no Change lead source button on the card sheet or the contact panel', pic2);
      if (soft(side1.document <= 1 && side2.document <= 1, 'MEDIUM', `Viewer phone sideways: ${JSON.stringify([side1, side2])}`, pic2)) check('Viewer on a phone: the board sheet and the contact panel don\'t scroll sideways', pic2);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- round 5

describe('round 5: Add it and Save on a list someone else changed; the summary when leads come together', () => {
  it('owner (laptop, dark) and admin (phone): Add it keeps a site the admin saved meanwhile; a stale Save is refused and puts the owner\'s change on the new list; a full list says so', async () => {
    const p = await newPage(people.owner);
    const a = await newPage(people.admin, { phone: true });
    await step('round 5 stale list', p, async () => {
      const adminSite = 'https://admin-r5.example';
      const adminSite2 = 'https://admin-r5b.example';
      const ownerSite = 'https://owner-r5.example';
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = $3, refused_count = 2, refused_at = now() WHERE account_id = $1`, [acct(), [bare], elsewhere]);
      // The owner's page loads first: the list is [bare] and the notice names the other site.
      await p.goto(`${app()}/settings?tab=deals`);
      await p.getByTestId('website-form-refused').waitFor({ timeout: 20_000 });
      // The admin, on a phone, saves one more site meanwhile.
      await a.goto(`${app()}/settings?tab=deals`);
      const aBox = a.getByTestId('website-form-origins');
      await aBox.waitFor({ timeout: 20_000 });
      await poll(() => aBox.inputValue(), (v) => v.includes(bare));
      await aBox.fill(`${bare}\n${adminSite}`);
      await a.getByTestId('website-form-save').click();
      const aSaved = await a.getByText(EN_SET.saved).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const afterAdmin = await poll(() => formRow(acct()), (r) => !!r && r.allowed_origins.includes(adminSite));
      const picA = await snap(a, 'admin', 'r5-admin-saves-a-site', `Phone: the admin saves ${adminSite} while the owner's page is open (saved: ${aSaved})`);
      // The owner presses Add it on the page loaded before the admin's save.
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      await p.getByTestId('website-form-refused-add').click();
      const added = await p.getByText(`${elsewhere} added. Its forms are accepted within a minute.`).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const row = await poll(() => formRow(acct()), (r) => !!r && r.allowed_origins.includes(elsewhere));
      const box = await poll(() => p.getByTestId('website-form-origins').inputValue(), (v) => v.includes(adminSite) && v.includes(elsewhere), 6000);
      await p.getByTestId('website-form-origins').scrollIntoViewIfNeeded().catch(() => {});
      const pic1 = await snap(p, 'owner', 'r5-add-it-keeps-admin-site', `Add it on a page loaded before the admin saved ${adminSite}: the list now holds ${row?.allowed_origins.length} sites`);
      note(`Round 5 Add it on a stale page: admin saved ${JSON.stringify(afterAdmin?.allowed_origins)}; after Add it ${JSON.stringify(row)}; box "${box.replace(/\n/g, ' | ')}"`);
      const want = [adminSite, bare, elsewhere].sort();
      if (soft(
        aSaved && added && same([...(row?.allowed_origins ?? [])].sort(), want) && row?.refused_origin === null && want.every((x) => box.includes(x)),
        'MEDIUM',
        `Add it on a stale page dropped a site or didn't refresh (round 5): DB ${JSON.stringify(row)}, box "${box}", admin saved ${aSaved}, toast ${added}`,
        pic1,
      )) check(`Add it on a page loaded before the admin saved ${adminSite} adds ${elsewhere} to the list as it is now (${want.length} sites, the admin's kept), clears the notice and shows all three in the box`, pic1);
      soft(aSaved, 'LOW', 'The admin\'s phone save showed no "saved" toast', picA);

      // A stale Save: the admin saves another site; the owner, still on the old page, types one and saves.
      await a.reload();
      await poll(() => aBox.inputValue(), (v) => v.includes(elsewhere));
      await aBox.fill([...want, adminSite2].join('\n'));
      await a.getByTestId('website-form-save').click();
      await poll(() => formRow(acct()), (r) => !!r && r.allowed_origins.includes(adminSite2));
      const ownerBox = p.getByTestId('website-form-origins');
      await ownerBox.fill(`${await ownerBox.inputValue()}\n${ownerSite}`);
      await p.getByTestId('website-form-save').click();
      const changed = await p.getByText(EN_SET.listChanged).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const staleRow = await formRow(acct());
      const merged = await poll(() => ownerBox.inputValue(), (v) => v.includes(adminSite2) && v.includes(ownerSite), 6000);
      await ownerBox.scrollIntoViewIfNeeded().catch(() => {});
      const pic2 = await snap(p, 'owner', 'r5-stale-save-refused', `Save on a list the admin changed meanwhile: "${changed ? EN_SET.listChanged : 'no toast'}"; the box shows the new list with the owner's site`);
      await p.getByTestId('website-form-save').click();
      const saved = await p.getByText(EN_SET.saved).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const finalRow = await poll(() => formRow(acct()), (r) => !!r && r.allowed_origins.includes(ownerSite));
      const pic3 = await snap(p, 'owner', 'r5-stale-save-then-saved', `Save again: ${finalRow?.allowed_origins.length} sites, the admin's ${adminSite2} and the owner's ${ownerSite} both kept`);
      note(`Round 5 stale Save: toast ${changed}; DB while refused ${JSON.stringify(staleRow?.allowed_origins)}; box "${merged.replace(/\n/g, ' | ')}"; after saving again ${JSON.stringify(finalRow?.allowed_origins)}`);
      const wantAll = [...want, adminSite2, ownerSite].sort();
      if (soft(
        changed && !staleRow?.allowed_origins.includes(ownerSite) && !!staleRow?.allowed_origins.includes(adminSite2) && wantAll.every((x) => merged.includes(x)),
        'MEDIUM',
        `A stale Save wasn't refused cleanly (round 5): toast ${changed}, DB ${JSON.stringify(staleRow?.allowed_origins)}, box "${merged}"`,
        pic2,
      ) && soft(saved && same([...(finalRow?.allowed_origins ?? [])].sort(), wantAll), 'MEDIUM', `Saving again lost a site: ${JSON.stringify(finalRow?.allowed_origins)}`, pic3)) {
        check(`A Save over a list the admin changed meanwhile is refused with "${EN_SET.listChanged}", changes nothing, and puts the owner's new site on the new list; saving again keeps all ${wantAll.length} sites`, pic3);
      }

      // A full list: 19 sites when the owner's page loads, the 20th saved by someone else, then Add it.
      const many = Array.from({ length: 19 }, (_, i) => `https://full${i + 1}-r5.example`);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = $3, refused_count = 1, refused_at = now() WHERE account_id = $1`, [acct(), [bare, ...many.slice(0, 18)], elsewhere]);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 });
      await sql.query(`UPDATE website_forms SET allowed_origins = $2 WHERE account_id = $1`, [acct(), [bare, ...many]]);
      await p.getByTestId('website-form-refused-add').click();
      const full = await p.getByText(EN_SET.listFull).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const fullRow = await formRow(acct());
      const fullBox = await poll(() => p.getByTestId('website-form-origins').inputValue(), (v) => v.includes(many[18]), 6000);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const pic4 = await snap(p, 'owner', 'r5-add-it-full-list', `Add it with 19 sites on the page and 20 saved meanwhile: "${full ? EN_SET.listFull : 'no toast'}"`);
      note(`Round 5 full list: toast ${full}; DB ${fullRow?.allowed_origins.length} sites, refused ${fullRow?.refused_origin}; box has the 20th: ${fullBox.includes(many[18])}`);
      if (soft(
        full && fullRow?.allowed_origins.length === 20 && fullRow.allowed_origins.includes(many[18]) && !fullRow.allowed_origins.includes(elsewhere) && fullRow.refused_origin === elsewhere && fullBox.includes(many[18]),
        'MEDIUM',
        `Add it on a list filled meanwhile (round 5): toast ${full}, DB ${JSON.stringify(fullRow)}, box has the 20th ${fullBox.includes(many[18])}`,
        pic4,
      )) check(`Add it on a page showing 19 sites, after someone else saved the 20th, says "${EN_SET.listFull}", changes nothing and shows the 20 saved sites`, pic4);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = NULL, refused_count = 0, refused_at = NULL WHERE account_id = $1`, [acct(), [bare]]);
    });
    await a.context().close();
    await p.context().close();
  }, T);

  it('three website leads at once past five this hour: owner and admin each get one summary counting all three; nobody else; no plain notice for them', async () => {
    const p = await newPage(people.owner);
    await step('round 5 summary race', p, async () => {
      const summaries = () =>
        sql
          .query(`SELECT user_id, title, contact_id FROM notifications WHERE account_id = $1 AND type = 'website_lead_summary' ORDER BY user_id`, [acct()])
          .then((r) => r.rows as { user_id: string; title: string; contact_id: string | null }[]);
      await sql.query(`DELETE FROM notifications WHERE account_id = $1 AND type = 'website_lead_summary'`, [acct()]);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, notice_count = 5, notice_hour_started_at = now() WHERE account_id = $1`, [acct(), [bare]]);
      // The form's 5-second copy must have the site: wait past it.
      await sleep(5500);
      const leads = [
        { name: 'R5 Race One', phone: '9844300051', message: 'R5 race one' },
        { name: 'R5 Race Two', phone: '9844300052', message: 'R5 race two' },
        { name: 'R5 Race Three', phone: '9844300053', message: 'R5 race three' },
      ];
      const res = await Promise.all(leads.map((l) => postForm(keyA, bare, l)));
      const made = await Promise.all(leads.map((l) => poll(() => contactByPhone(`91${l.phone}`), (x) => !!x)));
      const rows = await poll(summaries, (r) => r.length >= 2 && r.every((x) => x.title === '3'));
      await sleep(800);
      const again = await summaries();
      let plain = 0;
      for (const c of made) plain += (await websiteLeadsFor(c?.id ?? '00000000-0000-0000-0000-000000000000')).length;
      const want = [people.owner.id, people.admin.id].sort();
      const title = en.Notifications.websiteLeadsSummaryTitle.replace(/\{count, plural, one \{# more website lead\} other \{# more website leads\}\}/, '3 more website leads');
      await p.goto(`${app()}/notifications`);
      const shown = await p.getByText(title, { exact: true }).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
      const items = await p.getByText(/more website leads? in the last hour/).count();
      const pic = await snap(p, 'owner', 'r5-summary-three-at-once', `Three website leads at once past five this hour: one "${title}"`);
      note(`Round 5 summary race: posts ${res.map((r) => r.status).join('/')}; summaries ${JSON.stringify(again.map((x) => [x.user_id === people.owner.id ? 'owner' : x.user_id === people.admin.id ? 'admin' : x.user_id, x.title]))}; plain notices ${plain}; shown ${shown}, items ${items}`);
      if (soft(
        res.every((r) => r.status === 200) && made.every((c) => !!c) && rows.length === 2 && same(again.map((x) => x.user_id).sort(), want) && again.every((x) => x.title === '3' && x.contact_id === null) && plain === 0 && shown && items === 1,
        'MEDIUM',
        `Website leads arriving together past five (round 5): posts ${res.map((r) => r.status).join('/')}, summaries ${JSON.stringify(again)}, plain notices ${plain}, shown ${shown}, items on screen ${items}`,
        pic,
      )) check(`Three website leads posted at the same moment, past five this hour: the owner and the admin each have exactly one summary, "${title}" (the database keeps it with the count, so no lead is lost to the race); the agent and viewer none; no plain notice for the three`, pic);
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
    });
    await p.context().close();
  }, T);
});

describe('the whole run', () => {
  it('lists findings and page errors', () => {
    note(`Findings: ${findings.length}; uncaught page errors: ${pageErrors.length}`);
    if (pageErrors.length) finding('LOW', `Uncaught page errors during the run: ${pageErrors.slice(0, 5).join(' | ')}`);
    writeReport();
    // Round 4: every round-3 finding is fixed, so any finding fails the run.
    expect(findings).toEqual([]);
  }, T);
});
