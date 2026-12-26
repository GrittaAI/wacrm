// Lead source (part 5), round 2: the TESTER's own run, apart from the
// coder's lead-source.browser.test.ts and the round 1 tester's
// lead-source-qa.browser.test.ts. Every check here is soft: a failure is
// written down as a finding (with a screenshot) and the run goes on, so
// one run gives the whole picture. The last test lists the findings.
//
// Round 3 (the coder, from the tester's branch): the round-2 findings
// were fixed, so their checks are now hard (mustHold: the test fails),
// and the last test fails on any finding at all. Changed by design in
// round 3: a known person's post past the account's hourly cap gets 429
// too; posts with a private or loopback address (10.x, the browser on
// this machine) aren't held to the per-visitor limit, so that check uses
// a public test address; a site refused on 3 fresh reads in a row is
// remembered 30 s.
//
// One account (rupees) with an owner, an admin, an agent and a viewer,
// seeded with a card and a contact for every lead source at known ages
// (today, 3, 12, 20, 70 days), so the Dashboard tile can be checked
// against the board for each role and each period.
//
// Screenshots and report.md go to e2e-screenshots/lead-source-r2-qa/.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/lead-source-r2-qa.browser.test.ts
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
import en from '../../messages/en.json';
import es from '../../messages/es.json';
import { createCoach, pgClient, type Coach } from '../session';
import { sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-source-r2-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const PNID = `e2e-pnid-lsr2-${randomUUID().slice(0, 8)}`;
const T = 240_000;
const LOADING_WORDS = /\b(loading|waking|please wait|cargando|carregando)\b/i;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
type Who = Role | 'visitor';
const ROLES: Role[] = ['owner', 'admin', 'agent', 'viewer'];
const NAMES: Record<Role, string> = { owner: 'Rhea Owner', admin: 'Dev Admin', agent: 'Ira Agent', viewer: 'Kiran Viewer' };
const SRC = en.LeadSource.sources as Record<string, string>;
const ES = es.LeadSource as unknown as {
  sources: Record<string, string>;
  tile: Record<string, string>;
  filter: Record<string, string>;
  editor: Record<string, string>;
};

// People.
const WASIM = { name: 'Wasim Shaikh', phone: '+919833100001' };
const LINA = { name: 'Lina Das', phone: '+919833100002' };
const NOOR = { name: 'Noor Ahmed', phone: '+919833100003' };
const ZOE = { name: 'Zoe Fernandes', phone: '+919833100004' };
const OLDWEB = { name: 'Old Website Lead', phone: '+919833100005' };
const KABIR = { name: 'Kabir Rao', phone: '+919833100006', wa: '919833100006', ad: 'Winter bulk-up' };
const ASHA = { name: 'Asha Menon', wa: '919833100007', ad: 'New Year 12-week shred' };
const PRIYA = { name: 'Priya Website', phone: '98331 00008', wa: '919833100008', email: 'priya.w@example.com', msg: 'Do you do online coaching for beginners?' };
const HARI = { name: 'Hari Manual', phone: '+919833100009', wa: '919833100009' };
const ISHA = { name: 'Isha Import', phone: '+919833100010', wa: '919833100010' };
const JAI = { name: 'Jai Import', phone: '+919833100011' };
const MAL = {
  name: '<img src=x onerror="window.__xss=1">Mal <script>window.__xss=2</script>',
  phone: '98331 00012',
  wa: '919833100012',
  msg: '<b>hi</b><script>window.__xss=3</script>',
};
const UTM = { utm_source: 'instagram', utm_medium: 'paid', utm_campaign: 'jan-shred' };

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
const ids: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const findings: string[] = [];
const notes: string[] = [];
const pageErrors: string[] = [];
const browserPosts: number[] = [];
let shot = 0;
let ipSeq = 0;
const app = () => inject('e2e').app;
const acct = () => people.owner.accountId;
// Round 4: public-looking (benchmark-range) addresses: private ones now
// share one bucket per route (ten times the per-visitor limit).
const ip = () => `198.18.${16 + Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;

// ---------------------------------------------------------------- report

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Lead source (part 5) round 2: tester browser run',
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
const check = (t: string) => {
  checks.push(`PASS: ${t}`);
  writeReport();
};
const note = (t: string) => {
  notes.push(t);
  writeReport();
};
function finding(level: 'HIGH' | 'MEDIUM' | 'LOW', t: string) {
  findings.push(`${level}: ${t}`);
  checks.push(`FAIL (${level}): ${t}`);
  writeReport();
}
/** A soft assertion: true when it holds; otherwise a finding. */
function expectSoft(ok: boolean, level: 'HIGH' | 'MEDIUM' | 'LOW', failText: string): boolean {
  if (!ok) finding(level, failText);
  return ok;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A check fixed in round 3: written down as a finding, and the test fails (step() passes it on). */
class HardFail extends Error {}
function mustHold(ok: boolean, level: 'HIGH' | 'MEDIUM' | 'LOW', failText: string): void {
  if (ok) return;
  finding(level, `(fixed in round 3, broken again) ${failText}`);
  throw new HardFail(failText);
}

/** Runs a block; anything it throws is a finding (with a screenshot of `p`), not a stop; a HardFail fails the test. */
async function step(label: string, p: Page | null, fn: () => Promise<void>, level: 'HIGH' | 'MEDIUM' | 'LOW' = 'MEDIUM') {
  try {
    await fn();
  } catch (err) {
    if (err instanceof HardFail) throw err;
    const msg = (err as Error).message.split('\n')[0].slice(0, 300);
    let pic = '';
    if (p && !p.isClosed()) {
      pic = await snap(p, 'visitor', `error-${label.replace(/\W+/g, '-').slice(0, 40)}`, `Where "${label}" stopped`).catch(() => '');
    }
    finding(level, `${label}: could not finish (${msg})${pic ? ` [${pic}]` : ''}`);
  }
}

/** A loading word a person can see (sr-only text left out), or null. */
async function visibleWord(p: Page): Promise<string[] | null> {
  const found = await p.evaluate((src) => {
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
  return found ? [found] : null;
}

async function settle(p: Page) {
  await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(400);
}

async function snap(p: Page, who: Who, name: string, what: string): Promise<string> {
  const n = (shot += 1);
  const file = `${String(n).padStart(3, '0')}-${who}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  const where = p.url().replace(app(), '').replace(siteOrigin, '(coach site)').replace(evilOrigin, '(other site)');
  shots.push(`| ${n} | ${file} | ${where} | ${who === 'visitor' ? '' : `${NAMES[who]} (${who}): `}${what} |`);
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
const pipeBoard = (p: Page) => p.getByTestId('pipeline-board');
const contactsTable = (p: Page) => p.locator('main table tbody');
const sheet = (p: Page) => p.locator('[data-slot="sheet-content"]').last();
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));

/** "dealId=source" for the cards a board shows, sorted. */
async function boardCards(p: Page, testId: 'opportunity-board' | 'pipeline-board'): Promise<{ id: string; source: string; label: string }[]> {
  return p
    .getByTestId(testId)
    .locator('[data-card-id]')
    .evaluateAll((cards) =>
      cards.map((c) => ({
        id: c.getAttribute('data-card-id') ?? '',
        source: c.querySelector('[data-lead-source]')?.getAttribute('data-lead-source') ?? 'none',
        label: (c.querySelector('[data-lead-source]')?.textContent ?? '').trim(),
      })),
    );
}

/** Contacts rows as "name=source" (chip label checked too). */
async function contactRows(p: Page): Promise<string[]> {
  return contactsTable(p)
    .locator('tr')
    .evaluateAll((trs) =>
      trs
        .map((r) => r.querySelector('[data-lead-source]'))
        .filter((chip): chip is Element => !!chip)
        .map((chip) => `${(chip.parentElement?.firstElementChild?.textContent ?? '').trim()}=${chip.getAttribute('data-lead-source')}`)
        .sort(),
    );
}

async function pickFilter(p: Page, label: string) {
  await p.getByTestId('lead-source-filter').first().click();
  await p.getByRole('option', { name: label, exact: true }).click();
}

async function openOppCard(p: Page, dealId: string) {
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

/** Picks a source (and optionally a referrer and a note) in the open editor, then saves. */
async function editSource(p: Page, source: string, opts: { referrer?: string; note?: string } = {}) {
  const editor = p.getByTestId('lead-source-editor');
  await editor.waitFor({ timeout: 10_000 });
  await editor.getByRole('combobox', { name: 'Source' }).click();
  await p.getByRole('option', { name: source, exact: true }).click();
  if (opts.referrer) {
    await editor.getByPlaceholder('Search contacts').fill(opts.referrer.split(' ')[0]);
    await editor.getByRole('option', { name: new RegExp(opts.referrer) }).click({ timeout: 10_000 });
  }
  if (opts.note !== undefined) await editor.getByPlaceholder('Where did they hear about you?').fill(opts.note);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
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
    const sel = 'button, a[href], select, summary, label[for], [role="button"], [role="tab"], [role="option"], [role="combobox"], [role="row"][class*="cursor"]';
    const bad: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      const els = [scope, ...Array.from(scope.querySelectorAll<HTMLElement>(sel))].filter((el) => el.matches(sel));
      for (const el of els as HTMLElement[]) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
        // A label for a text field shows the text cursor, by design.
        if (el.matches('label[for]')) continue;
        const cursor = getComputedStyle(el).cursor;
        // Cards you can drag show the grab hand.
        if (cursor !== 'pointer' && cursor !== 'grab') bad.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}": ${cursor}`);
      }
    }
    return [...new Set(bad)];
  }, root);
}

/** The tile's rows as source → { leads, won, value }. */
async function tileRows(p: Page): Promise<Record<string, { leads: number; won: number; value: string }>> {
  const rows = await p
    .getByTestId('leads-by-source')
    .locator('[data-testid^="leads-by-source-"]')
    .evaluateAll((rs) =>
      rs.map((r) => {
        const cells = Array.from(r.querySelectorAll('[role="cell"]')).map((c) => (c.textContent ?? '').trim());
        return [r.getAttribute('data-testid')!.replace('leads-by-source-', ''), cells[2], cells[3], cells[4]] as const;
      }),
    );
  const out: Record<string, { leads: number; won: number; value: string }> = {};
  for (const [s, l, w, v] of rows) out[s] = { leads: Number(l.replace(/\D/g, '')), won: Number(w.replace(/\D/g, '')), value: v ?? '' };
  return out;
}
const leadsOf = (t: Record<string, { leads: number; won: number }>) =>
  Object.fromEntries(Object.entries(t).map(([k, v]) => [k, `${v.leads}/${v.won}`]).sort());

// ---------------------------------------------------------------- data helpers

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
    `SELECT d.id, d.status, d.lead_source, d.lead_source_detail, d.notes FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
      WHERE d.contact_id = $1 AND p.is_enquiries ORDER BY d.created_at`,
    [contactId],
  );
  return r.rows as { id: string; status: string; lead_source: string; lead_source_detail: Record<string, unknown>; notes: string | null }[];
}

const countOf = async (q: string, args: unknown[]) => Number((await sql.query(q, args)).rows[0].n);

async function poll<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
  const until = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 400));
    v = await fn();
  }
  return v;
}

/** A signed WhatsApp Cloud API text message, with an ad referral when `ad` is given. */
async function waMessage(from: string, name: string, text: string, ad?: { id: string; headline: string }) {
  const message: Record<string, unknown> = { from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } };
  if (ad) {
    message.referral = { source_url: `https://fb.me/${ad.id}`, source_id: ad.id, source_type: 'ad', headline: ad.headline, body: 'Message us', media_type: 'image', ctwa_clid: `clid-${ad.id}` };
  }
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba-r2', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550003333', phone_number_id: PNID },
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

/** A form post from Node, in its own per-visitor bucket. */
async function postForm(key: string, fields: Record<string, string>, opts: { origin?: string | null; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip(), ...(opts.headers ?? {}) };
  if (opts.origin !== null) headers.origin = opts.origin ?? siteOrigin;
  return fetch(new URL(`/api/forms/${key}`, app()), { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}

async function api(body: unknown) {
  const res = await fetch(new URL('/api/v1/contacts', app()), {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, body: json, source: ((json?.data ?? json) as Record<string, unknown> | null)?.lead_source };
}

/**
 * Round 3: posts from the visitor's Chromium come from this machine
 * (a loopback address, which says nothing about who sent them), so
 * they aren't held to the per-visitor limit and need no spacing; they
 * are only counted.
 */
async function paceBrowserPost() {
  browserPosts.push(Date.now());
}

async function sendSnippet(v: Page, f: { name?: string; phone: string; email?: string; message?: string }, before?: () => Promise<void>) {
  if (f.name !== undefined) await v.getByPlaceholder('Your name').fill(f.name);
  await v.getByPlaceholder('WhatsApp number').fill(f.phone);
  if (f.email) await v.getByPlaceholder('Email').fill(f.email);
  if (f.message) await v.getByPlaceholder('Message').fill(f.message);
  if (before) await before();
  // So a second send on the same page isn't read from the first one's answer.
  await v.evaluate(() => {
    const st = document.querySelector('.pushup-form-status');
    if (st) st.textContent = '';
  });
  await paceBrowserPost();
  await v.getByRole('button', { name: 'Send' }).click();
}
const THANKS = "Thanks! We'll message you on WhatsApp soon.";
const FAILED = 'Something went wrong. Please try again.';
async function snippetStatus(v: Page): Promise<string> {
  await poll(async () => (await v.locator('.pushup-form-status').textContent()) ?? '', (t) => t !== '' && t !== 'Sending…', 15_000);
  return ((await v.locator('.pushup-form-status').textContent()) ?? '').trim();
}

function sitePage(body: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coach Rhea</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:32px auto;padding:0 16px;color:#111}
.pushup-form{display:grid;gap:10px}.pushup-form input,.pushup-form textarea{padding:10px;border:1px solid #bbb;border-radius:8px;font:inherit}
.pushup-form button{padding:12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer}</style></head>
<body><h1>Online coaching with Rhea</h1>${body}</body></html>`;
}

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
  const owner = people.owner.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct()]);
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

  ids.kabir = await contact(KABIR.phone, KABIR.name, 'manual', {}, 100);
  // WhatsApp, 3 days old, the agent's chat.
  ids.wasim = await contact(WASIM.phone, WASIM.name, 'whatsapp', {}, 3);
  ids.wasimChat = await chat(ids.wasim, people.agent.id);
  ids.wasimDeal = await enquiry(ids.wasim, ids.wasimChat, 'whatsapp', {}, 3);
  // Referral from Kabir, 12 days old, the agent's chat.
  ids.lina = await contact(LINA.phone, LINA.name, 'referral', { referred_by_contact_id: ids.kabir, note: 'Gym buddy' }, 12);
  ids.linaDeal = await enquiry(ids.lina, await chat(ids.lina, people.agent.id), 'referral', { referred_by_contact_id: ids.kabir, note: 'Gym buddy' }, 12);
  // Referral whose referrer is then deleted, today.
  const temp = await contact('+919833100099', 'Temp Referrer', 'manual');
  ids.noor = await contact(NOOR.phone, NOOR.name, 'referral', { referred_by_contact_id: temp });
  ids.noorDeal = await enquiry(ids.noor, await chat(ids.noor, null), 'referral', { referred_by_contact_id: temp }, 0);
  await sql.query(`DELETE FROM contacts WHERE id = $1`, [temp]);
  // Other with a note, 20 days old, won 5 days ago for ₹15,000.
  ids.zoe = await contact(ZOE.phone, ZOE.name, 'other', { note: 'Yoga studio flyer' }, 20);
  ids.zoeDeal = await enquiry(ids.zoe, await chat(ids.zoe, null), 'other', { note: 'Yoga studio flyer' }, 20);
  await win(ids.zoeDeal, 15000, 5);
  // Website, 70 days old, won 45 days ago for ₹20,000 (past the board's 30-day window for closed cards).
  ids.oldweb = await contact(OLDWEB.phone, OLDWEB.name, 'website', { page_url: 'https://coach-rhea.example/plans' }, 70);
  ids.oldwebDeal = await enquiry(ids.oldweb, null, 'website', { page_url: 'https://coach-rhea.example/plans' }, 70);
  await win(ids.oldwebDeal, 20000, 45);

  ptBoard = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Personal training', now() + interval '1 second') RETURNING id`, [owner, acct()])
  ).rows[0].id as string;
  for (const [i, name] of ['Trial booked', 'Package sold', 'Done'].entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [ptBoard, name, i]);
  }
  ids.vip = (await sql.query(`INSERT INTO tags (user_id, account_id, name, color) VALUES ($1,$2,'VIP','#f59e0b') RETURNING id`, [owner, acct()])).rows[0].id as string;

  const key = generateApiKey();
  apiKey = key.plaintext;
  await sql.query(
    `INSERT INTO api_keys (account_id, created_by, name, key_prefix, key_hash, scopes) VALUES ($1,$2,'QA r2',$3,$4,$5)`,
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

// ---------------------------------------------------------------- website form: Settings

describe('Settings › Website form', () => {
  it('owner (light): off until a site is listed; posts refused with a notice; then the site is added', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('owner website form setup', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      const card = p.getByTestId('website-form-card');
      await card.waitFor({ timeout: 20_000 });
      const pre = p.getByTestId('website-form-snippet');
      snippet = (await poll(async () => (await pre.textContent()) ?? '', (t) => /wf_[0-9a-f]{32}/.test(t))) ?? '';
      formKey = snippet.match(/wf_[0-9a-f]{32}/)![0];
      const off = await p.getByTestId('website-form-off').innerText().catch(() => '');
      expectSoft(off.includes('The form is off until you add your website below'), 'MEDIUM', `Settings shows no "form is off" notice with no site listed (saw "${off}")`);
      await card.scrollIntoViewIfNeeded();
      await snap(p, 'owner', 'settings-form-off', 'Settings › Website form with no site listed: the "form is off" notice');
      const bad = await notPointer(p, '[data-testid="website-form-card"]');
      expectSoft(bad.length === 0, 'LOW', `Website form card controls without the hand cursor: ${bad.join('; ')}`);

      // A visitor on the coach's site before any site is listed: refused.
      const v = await newPage(null);
      await v.goto(`${siteOrigin}/`);
      await sendSnippet(v, { name: 'Too Early', phone: '98331 00090' });
      const said = await snippetStatus(v);
      await snap(v, 'visitor', 'site-before-listed', `The coach's site before it is listed: "${said}"`);
      await v.context().close();
      const r = await postForm(formKey, { name: 'Too Early 2', phone: '9833100091' });
      const rb = (await r.json().catch(() => ({}))) as { error?: string };
      const none = !(await contactByPhone('919833100090')) && !(await contactByPhone('919833100091'));
      if (expectSoft(said === FAILED && r.status === 403 && none, 'HIGH', `With no site listed a post was not refused (snippet "${said}", API ${r.status}, contact saved: ${!none})`)) {
        check(`No site listed: the snippet says "${said}", a post gets 403 "${rb.error}", nothing is saved; Settings says the form is off`);
      }
      // Round 3 (M2): the refusal shows in Settings, with the site.
      const noted = await poll(
        async () => (await sql.query(`SELECT refused_origin FROM website_forms WHERE account_id = $1`, [acct()])).rows[0]?.refused_origin as string | null,
        (o) => !!o,
      );
      await p.reload();
      await p.getByTestId('website-form-card').waitFor({ timeout: 20_000 });
      const notice = await poll(() => p.getByTestId('website-form-refused').innerText().catch(() => ''), (t) => t !== '');
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      await snap(p, 'owner', 'settings-refused-notice', `Round 3: Settings names the refused site: "${notice.replace(/\s+/g, ' ')}"`);
      mustHold(noted === siteOrigin && notice.includes(`Posts from ${siteOrigin} were refused`), 'MEDIUM', `The refused posts from the coach's site are not shown in Settings (saved ${noted}, notice "${notice}")`);
      check(`Round 3: the refused posts show in Settings as "${notice.split('.')[0]}." with Add it and Dismiss`);

      await p.getByTestId('website-form-origins').fill(`${siteOrigin}/\n${siteOrigin}`);
      await p.getByTestId('website-form-save').click();
      const saved = await poll(
        async () => (await sql.query(`SELECT allowed_origins FROM website_forms WHERE account_id = $1`, [acct()])).rows[0]?.allowed_origins as string[] | undefined,
        (v) => !!v && v.length > 0,
      );
      expectSoft(same(saved, [siteOrigin]), 'LOW', `The allowed site was saved as ${JSON.stringify(saved)}, not ${siteOrigin}`);
      const offGone = (await poll(() => p.getByTestId('website-form-off').count(), (n) => n === 0, 10_000)) === 0;
      expectSoft(offGone, 'LOW', 'The "form is off" notice stays after a site is saved');
      const refusedGone = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 10_000)) === 0;
      mustHold(refusedGone, 'LOW', 'The refused-site notice stays after that site is saved');
      await snap(p, 'owner', 'settings-form-site-saved', 'The coach site saved; the notice is gone');
      check(`Owner saved "${siteOrigin}/" and "${siteOrigin}" and it is kept as ${JSON.stringify(saved)}; the off notice and the refused-site notice go`);
    });
    await p.context().close();
  }, T);

  it('owner on a phone (dark): the website form card fits and its buttons are finger-sized', async () => {
    const p = await newPage(people.owner, { phone: true });
    await step('website form card on a phone', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      await p.getByTestId('website-form-card').waitFor({ timeout: 20_000 });
      await p.getByTestId('website-form-snippet').waitFor({ timeout: 15_000 });
      await p.getByTestId('website-form-card').scrollIntoViewIfNeeded();
      const side = await sidewaysOverflow(p);
      const small = await smallTargets(p, '[data-testid="website-form-card"]');
      await snap(p, 'owner', 'phone-settings-form', 'Phone, dark: Settings › Website form');
      expectSoft(side.document <= 1, 'MEDIUM', `Settings › Website form scrolls sideways on a phone (${JSON.stringify(side)})`);
      expectSoft(small.length === 0, 'LOW', `Website form card controls under 44px on a phone: ${small.join('; ')}`);
      note(`Phone website form card: sideways ${JSON.stringify(side)}, under 44px: ${small.join('; ') || 'none'}`);
      if (side.document <= 1 && !small.length) check('Phone: the website form card does not scroll sideways and its controls are at least 44px');
    });
    await p.context().close();
  }, T);

  it('agent and viewer: no website form at all (screen, page data, database)', async () => {
    for (const who of ['agent', 'viewer'] as const) {
      const p = await newPage(people[who]);
      await step(`${who} has no website form`, p, async () => {
        const bodies: string[] = [];
        p.on('response', async (r) => {
          if (!r.url().startsWith(app())) return;
          const ct = r.headers()['content-type'] ?? '';
          if (!/json|text|javascript/.test(ct)) return;
          bodies.push(await r.text().catch(() => ''));
        });
        await p.goto(`${app()}/settings?tab=deals`);
        await settle(p);
        await p.waitForTimeout(1200);
        const cards = await p.getByTestId('website-form-card').count();
        const text = await p.locator('main').innerText();
        const leak = bodies.some((b) => b.includes(formKey));
        await snap(p, who, 'settings-no-form', `${NAMES[who]}: Settings › Deals & currency with no Website form`);
        const rpc = await people[who].db.rpc('website_form_settings', { p_account_id: acct() });
        const upd = await people[who].db.rpc('update_website_form', { p_account_id: acct(), p_allowed_origins: ['https://evil.example'], p_default_country_code: '1' });
        const rot = await people[who].db.rpc('rotate_website_form_key', { p_account_id: acct() });
        const ok =
          expectSoft(cards === 0 && !text.includes('Website form'), 'HIGH', `${who} sees the Website form in Settings`) &&
          expectSoft(!leak, 'HIGH', `${who}'s Settings page data carries the form key`) &&
          expectSoft(!!rpc.error && !!upd.error && !!rot.error, 'HIGH', `${who} can read or change the website form through the data API (read ${rpc.error ? 'refused' : 'allowed'}, update ${upd.error ? 'refused' : 'allowed'}, rotate ${rot.error ? 'refused' : 'allowed'})`);
        if (ok) check(`${NAMES[who]} (${who}): no Website form on Settings, the form key appears in none of the page's responses, and the database refuses read, update and new key`);
      });
      await p.context().close();
    }
    const row = (await sql.query(`SELECT form_key, allowed_origins FROM website_forms WHERE account_id = $1`, [acct()])).rows[0];
    expectSoft(row.form_key === formKey && same(row.allowed_origins, [siteOrigin]), 'HIGH', 'The form key or site list changed after the agent/viewer tries');
  }, T);
});

// ---------------------------------------------------------------- website form: visitors

describe('the website form from the visitor side', () => {
  it('a new visitor: contact + card Website with page and campaign, a note, owner and admin told', async () => {
    const v = await newPage(null, { scheme: 'light' });
    await step('new website visitor', v, async () => {
      // Round 4 (L-7): past five website-lead notices an hour one summary
      // stands in for the rest; this checks a plain notice, so the hour's
      // count starts afresh (the summary is checked in r3-qa).
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
      await v.goto(`${siteOrigin}/plans?${new URLSearchParams({ ...UTM, gclid: 'secret-click-id' }).toString()}`);
      await sendSnippet(v, { name: PRIYA.name, phone: PRIYA.phone, email: PRIYA.email, message: PRIYA.msg });
      const said = await snippetStatus(v);
      await snap(v, 'visitor', 'site-sent', `Visitor sent the form on the coach's site: "${said}"`);
      expectSoft(said === THANKS, 'HIGH', `A good post from the listed site answered "${said}"`);
      const c = await poll(() => contactByPhone(PRIYA.wa), (x) => !!x);
      if (!expectSoft(!!c, 'HIGH', 'The website visitor was not saved as a contact')) return;
      ids.priya = c!.id;
      const d = await poll(() => dealsOf(c!.id), (x) => x.length > 0);
      ids.priyaDeal = d[0]?.id;
      const noteRows = (await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1`, [c!.id])).rows.map((r) => r.note_text as string);
      const told = await poll(
        async () => (await sql.query(`SELECT user_id, title, body FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [c!.id])).rows,
        (r) => r.length >= 2,
      );
      const toldIds = told.map((r) => r.user_id).sort();
      const detail = c!.lead_source_detail;
      const okContact = expectSoft(
        c!.lead_source === 'website' && c!.email === PRIYA.email && detail.utm_campaign === 'jan-shred' && detail.page_url === `${siteOrigin}/plans`,
        'HIGH',
        `Website contact saved wrong: ${JSON.stringify(c)}`,
      );
      const okLeak = expectSoft(!JSON.stringify(detail).includes('secret-click-id'), 'MEDIUM', `The page's other query values (gclid) were kept in the lead detail: ${JSON.stringify(detail)}`);
      const okCard = expectSoft(d.length === 1 && d[0].lead_source === 'website' && d[0].lead_source_detail.utm_source === 'instagram', 'HIGH', `Website card wrong: ${JSON.stringify(d)}`);
      const okNote = expectSoft(noteRows.some((n) => n.includes(PRIYA.msg)), 'MEDIUM', `The visitor's message is not on the contact's notes (${JSON.stringify(noteRows)})`);
      const okTold = expectSoft(
        same(toldIds, [people.owner.id, people.admin.id].sort()),
        'MEDIUM',
        `Website lead notification went to ${JSON.stringify(told.map((r) => Object.entries(people).find(([, x]) => x.id === r.user_id)?.[0]))}, expected owner and admin only`,
      );
      if (okContact && okLeak && okCard && okNote && okTold) {
        check(`New visitor ${PRIYA.name} from ${siteOrigin}/plans?utm…&gclid=…: contact and Opportunity card with source Website, page ${detail.page_url}, utm_source/medium/campaign kept, gclid dropped; email kept; the message is a note; owner and admin are told (title "${told[0]?.title}"), agent and viewer aren't`);
      }
    });
    await v.context().close();
  }, T);

  it('the same form sent again within 10 minutes writes nothing; a follow-up message is checked', async () => {
    const v = await newPage(null);
    await step('repeat posts', v, async () => {
      if (!ids.priya) throw new Error('no first website lead');
      const before = {
        contacts: await countOf(`SELECT count(*) n FROM contacts WHERE account_id = $1`, [acct()]),
        deals: await countOf(`SELECT count(*) n FROM deals WHERE contact_id = $1`, [ids.priya]),
        notes: await countOf(`SELECT count(*) n FROM contact_notes WHERE contact_id = $1`, [ids.priya]),
        told: await countOf(`SELECT count(*) n FROM notifications WHERE contact_id = $1`, [ids.priya]),
      };
      await v.goto(`${siteOrigin}/plans`);
      await sendSnippet(v, { name: PRIYA.name, phone: PRIYA.phone, email: PRIYA.email, message: PRIYA.msg });
      const said = await snippetStatus(v);
      await new Promise((r) => setTimeout(r, 1500));
      const after = {
        contacts: await countOf(`SELECT count(*) n FROM contacts WHERE account_id = $1`, [acct()]),
        deals: await countOf(`SELECT count(*) n FROM deals WHERE contact_id = $1`, [ids.priya]),
        notes: await countOf(`SELECT count(*) n FROM contact_notes WHERE contact_id = $1`, [ids.priya]),
        told: await countOf(`SELECT count(*) n FROM notifications WHERE contact_id = $1`, [ids.priya]),
      };
      if (expectSoft(said === THANKS && same(before, after), 'MEDIUM', `Sending the same form again wrote something: before ${JSON.stringify(before)}, after ${JSON.stringify(after)} (snippet "${said}")`)) {
        check(`The same name, number and message sent again a minute later: the visitor sees "${said}", and nothing new is written (contacts, cards, notes, notifications unchanged: ${JSON.stringify(after)})`);
      }

      // A follow-up with a different message while the card is open.
      const follow = 'Also, what are your prices?';
      const toldBefore = await countOf(`SELECT count(*) n FROM notifications WHERE contact_id = $1`, [ids.priya]);
      await sendSnippet(v, { phone: PRIYA.phone, message: follow });
      const said2 = await snippetStatus(v);
      await new Promise((r) => setTimeout(r, 1500));
      const onNotes = (await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1`, [ids.priya])).rows.map((r) => r.note_text as string).join('\n');
      const onCard = (await dealsOf(ids.priya)).map((d) => d.notes ?? '').join('\n');
      const toldBodies = (await sql.query(`SELECT body FROM notifications WHERE contact_id = $1 ORDER BY created_at`, [ids.priya])).rows.map((r) => r.body as string);
      const kept = onNotes.includes(follow) || onCard.includes(follow);
      note(`Follow-up form (new message, card open): snippet "${said2}"; on contact notes: ${onNotes.includes(follow)}; on the card: ${onCard.includes(follow)}; notifications now ${toldBodies.length} (${JSON.stringify(toldBodies)})`);
      await snap(v, 'visitor', 'site-follow-up', `A follow-up message sent with the same number: "${said2}"`);
      mustHold(
        kept && onNotes.includes(follow),
        'MEDIUM',
        `A second form from the same visitor with a new message, while their card is open, is answered "${said2}" but the message is not on the contact's notes (on the card: ${onCard.includes(follow)}). Steps: send the form, then send it again from the same number with a different message; open the contact.`,
      );
      // Round 3 (H1): a known person whose card is open is news to nobody.
      mustHold(toldBodies.length === toldBefore, 'HIGH', `A follow-up from a known person with an open card notified someone (notifications ${toldBefore} → ${toldBodies.length})`);
      check(`A follow-up message from the same visitor ("${said2}") is kept as a note on the contact; round 3: nobody is notified (still ${toldBodies.length} notifications)`);
    });
    await v.context().close();
  }, T);

  it('honeypot, another site, a typo in the number, a bad email: nothing saved, and what the visitor sees', async () => {
    const v = await newPage(null);
    await step('honeypot via the snippet', v, async () => {
      await v.goto(`${siteOrigin}/`);
      await sendSnippet(v, { name: 'Bot Bot', phone: '98331 00020' }, async () => {
        await v.evaluate(() => {
          const trap = document.querySelector<HTMLInputElement>('input[name="pf_hp_x7"]');
          if (trap) trap.value = 'http://spam.example';
        });
      });
      const said = await snippetStatus(v);
      await new Promise((r) => setTimeout(r, 1000));
      const saved = await contactByPhone('919833100020');
      if (expectSoft(said === THANKS && !saved, 'HIGH', `Honeypot filled: snippet "${said}", contact saved: ${!!saved}`)) {
        check(`A bot that fills the hidden field sees "${said}" (it learns nothing) and nothing is saved`);
      }
      const hidden = await v.evaluate(() => {
        const el = document.querySelector<HTMLInputElement>('input[name="pf_hp_x7"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { right: r.right, tab: el.tabIndex, ariaHidden: el.closest('[aria-hidden="true"]') !== null, autocomplete: el.autocomplete };
      });
      expectSoft(!!hidden && hidden.right < 0 && hidden.tab === -1 && hidden.ariaHidden, 'MEDIUM', `The hidden field can be seen or reached by a person: ${JSON.stringify(hidden)}`);
    });
    await step('another site', v, async () => {
      await v.goto(`${evilOrigin}/`);
      await sendSnippet(v, { name: 'Copied Form', phone: '98331 00021' });
      const said = await snippetStatus(v);
      await snap(v, 'visitor', 'other-site-refused', `The same code on a site not in the list: "${said}"`);
      const saved = await contactByPhone('919833100021');
      if (expectSoft(said === FAILED && !saved, 'HIGH', `Another site: snippet "${said}", contact saved: ${!!saved}`)) check(`The code pasted on another site (${evilOrigin}) says "${said}" and saves nothing`);
    });
    await step('a typo in the number from the snippet', v, async () => {
      await v.goto(`${siteOrigin}/`);
      await sendSnippet(v, { name: 'Typo Person', phone: '98-331' });
      const said = await snippetStatus(v);
      await snap(v, 'visitor', 'site-bad-number', `The visitor typed "98-331" as their number: "${said}"`);
      mustHold(said === en.LeadSource.snippet.badPhone, 'LOW', `A visitor who mistypes their WhatsApp number (e.g. "98-331") sees "${said}", not "${en.LeadSource.snippet.badPhone}"`);
      check(`A mistyped number shows "${said}"`);
    });
    await v.context().close();

    const res: Record<string, number> = {};
    const badPhones = ['call me', '12', '+', '<script>1</script>', '0000000000000000000', '+91 98331'];
    for (const ph of badPhones) res[`phone "${ph}"`] = (await postForm(formKey, { name: 'Junk', phone: ph })).status;
    const badEmail = await postForm(formKey, { name: 'Bad email', phone: '9833100022', email: 'a@b' });
    res['email "a@b"'] = badEmail.status;
    const longName = await postForm(formKey, { name: 'N'.repeat(5000), phone: '9833100023' });
    res['5000-char name'] = longName.status;
    const unknown = await postForm(`wf_${'1'.repeat(32)}`, { phone: '9833100024' });
    res['unknown key'] = unknown.status;
    const weird = await postForm('../../etc', { phone: '9833100024' });
    res['bad key'] = weird.status;
    const noOrigin = await postForm(formKey, { phone: '9833100025' }, { origin: null });
    res['no Origin'] = noOrigin.status;
    const nullOrigin = await postForm(formKey, { phone: '9833100026' }, { origin: 'null' });
    res['Origin: null (sandboxed page)'] = nullOrigin.status;
    const lookalike = await postForm(formKey, { phone: '9833100027' }, { origin: `${siteOrigin}.evil.example` });
    res['look-alike origin'] = lookalike.status;
    note(`Endpoint answers: ${JSON.stringify(res)}`);
    const longSaved = await contactByPhone('919833100023');
    note(`5000-character name saved as ${longSaved?.name.length ?? 'nothing'} characters`);
    const saved = await sql.query(
      `SELECT phone FROM contacts WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') IN ('919833100022','919833100024','919833100025','919833100026','919833100027')`,
      [acct()],
    );
    const ok =
      expectSoft(badPhones.every((ph) => res[`phone "${ph}"`] === 400), 'MEDIUM', `Bad phones not all refused with 400: ${JSON.stringify(res)}`) &&
      expectSoft(res['email "a@b"'] === 400, 'LOW', `A bad email "a@b" answered ${res['email "a@b"']}`) &&
      expectSoft(res['unknown key'] === 404 && res['bad key'] === 404, 'MEDIUM', `Unknown/bad key answered ${res['unknown key']}/${res['bad key']}`) &&
      expectSoft(res['no Origin'] === 403 && res['Origin: null (sandboxed page)'] === 403 && res['look-alike origin'] === 403, 'HIGH', `A post with no Origin, Origin null or a look-alike origin was not refused: ${JSON.stringify(res)}`) &&
      expectSoft(saved.rows.length === 0, 'HIGH', `Refused posts saved contacts: ${JSON.stringify(saved.rows)}`) &&
      expectSoft(!longSaved || longSaved.name.length <= 120, 'LOW', `A 5000-character name was saved whole (${longSaved?.name.length})`);
    if (ok) check(`Endpoint refusals: ${Object.entries(res).map(([k, s]) => `${k} → ${s}`).join('; ')}; none of the refused ones saved a contact; a 5000-character name is cut to ${longSaved?.name.length ?? '–'} characters`);
  }, T);

  it('oversized bodies: declared, chunked, and just under the cap', async () => {
    await step('oversized bodies', null, async () => {
      const declared = await postForm(formKey, { phone: '9833100030', message: 'x'.repeat(20_000) });
      const chunked = await fetch(new URL(`/api/forms/${formKey}`, app()), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: siteOrigin, 'x-forwarded-for': ip() },
        body: Readable.toWeb(Readable.from((function* () {
          yield Buffer.from('phone=9833100031&message=');
          for (let i = 0; i < 40; i++) yield Buffer.from('y'.repeat(1000));
        })())) as unknown as BodyInit,
        duplex: 'half',
      } as RequestInit);
      // A JSON body that claims a small Content-Length is not possible with fetch; a lying
      // header is checked as a header only (the stream is still counted).
      const jsonBig = await fetch(new URL(`/api/forms/${formKey}`, app()), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: siteOrigin, 'x-forwarded-for': ip() },
        body: JSON.stringify({ phone: '+919833100032', message: 'z'.repeat(17_000) }),
      });
      const multipart = new FormData();
      multipart.set('phone', '9833100033');
      multipart.set('message', 'm'.repeat(30_000));
      const mp = await fetch(new URL(`/api/forms/${formKey}`, app()), { method: 'POST', headers: { origin: siteOrigin, 'x-forwarded-for': ip() }, body: multipart });
      const under = await postForm(formKey, { name: 'Long Message', phone: '9833100034', message: 'u'.repeat(15_000) });
      const answers = { declared: declared.status, chunked: chunked.status, json17k: jsonBig.status, multipart30k: mp.status, under15k: under.status };
      note(`Size answers: ${JSON.stringify(answers)}`);
      const savedBig = await sql.query(
        `SELECT phone FROM contacts WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') IN ('919833100030','919833100031','919833100032','919833100033')`,
        [acct()],
      );
      const underC = await poll(() => contactByPhone('919833100034'), (x) => !!x, 5000);
      const underNote = underC ? (await sql.query(`SELECT length(note_text) AS n FROM contact_notes WHERE contact_id = $1`, [underC.id])).rows[0]?.n : null;
      const ok =
        expectSoft(declared.status === 413 && chunked.status === 413 && jsonBig.status === 413 && mp.status === 413, 'HIGH', `An oversized body was not refused with 413: ${JSON.stringify(answers)}`) &&
        expectSoft(savedBig.rows.length === 0, 'HIGH', `An oversized post saved a contact: ${JSON.stringify(savedBig.rows)}`) &&
        expectSoft(under.status === 200 && !!underC, 'LOW', `A 15 KB post (under the cap) answered ${under.status}`);
      if (ok) check(`Oversized posts refused with 413 and nothing saved: declared 20 KB, chunked 40 KB with no Content-Length, JSON 17 KB, multipart 30 KB; a 15 KB post is taken (its message kept as ${underNote} characters)`);
    });
  }, T);

  it('script and image tags from the form show as plain text (card, contact, notifications)', async () => {
    const v = await newPage(null);
    const p = await newPage(people.owner);
    await step('tags as text', p, async () => {
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]); // round 4, L-7: a plain notice is checked
      await v.goto(`${siteOrigin}/x?utm_campaign=${encodeURIComponent('<svg onload=alert(1)>camp')}`);
      await sendSnippet(v, { name: MAL.name, phone: MAL.phone, message: MAL.msg });
      const said = await snippetStatus(v);
      expectSoft(said === THANKS, 'MEDIUM', `Form with tags in it answered "${said}"`);
      const c = await poll(() => contactByPhone(MAL.wa), (x) => !!x);
      if (!c) throw new Error('not saved');
      ids.mal = c.id;
      const deal = (await poll(() => dealsOf(c.id), (x) => x.length > 0))[0];
      const xss = () => p.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null);
      let dialogs = 0;
      p.on('dialog', (d) => {
        dialogs += 1;
        void d.dismiss();
      });
      await p.goto(`${app()}/boards`);
      await openOppCard(p, deal.id);
      const field = await p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText();
      const madeEls = await p.locator('[data-slot="sheet-content"] img[src="x"], [data-slot="sheet-content"] svg[onload]').count();
      await snap(p, 'owner', 'xss-card', 'A card from a form with tags in the name and campaign: shown as text');
      await p.goto(`${app()}/notifications`);
      const notif = p.getByText('New website lead:', { exact: false }).filter({ hasText: 'Mal' }).first();
      await notif.waitFor({ timeout: 20_000 });
      const notifText = await notif.innerText();
      await snap(p, 'owner', 'xss-notifications', 'Notifications: the website lead title shows the tags as text');
      await p.goto(`${app()}/contacts`);
      const row = contactsTable(p).locator('tr', { hasText: 'Mal' });
      await row.waitFor({ timeout: 20_000 });
      const rowText = await row.innerText();
      const ok = expectSoft(
        (await xss()) === null && dialogs === 0 && madeEls === 0 && field.includes('<svg onload=alert(1)>camp') && notifText.includes('<img') && rowText.includes('<script>'),
        'HIGH',
        `Tags from the form ran or did not show as text: __xss=${await xss()}, dialogs ${dialogs}, made elements ${madeEls}, card "${field.slice(0, 80)}", notification "${notifText.slice(0, 80)}"`,
      );
      if (ok) check('Script, image and svg tags sent in the form\'s name, message and utm_campaign show as plain text on the card, in Notifications and in Contacts; nothing runs (no dialog, window.__xss unset)');
    });
    await v.context().close();
    await p.context().close();
  }, T);

  it('per-visitor rate limit; the hourly cap on new people (a known person still gets through)', async () => {
    await step('rate limits', null, async () => {
      // A public (documentation) address: private ones say nothing about
      // who sent the post, so they share one bucket per route instead
      // (round 4: ten times the per-visitor limit).
      const one = '198.51.100.77';
      const statuses: number[] = [];
      let retry: string | null = null;
      for (let i = 0; i < 12; i++) {
        const r = await postForm(formKey, { phone: 'x' }, { headers: { 'x-forwarded-for': one } });
        statuses.push(r.status);
        if (r.status === 429 && !retry) retry = r.headers.get('retry-after');
      }
      note(`One visitor, 12 posts in a row: ${statuses.join(', ')} (Retry-After ${retry})`);
      // A visitor spoofing "x-forwarded-for: 1.2.3.4, <real>": the last hop counts.
      const spoof = await postForm(formKey, { phone: 'x' }, { headers: { 'x-forwarded-for': `1.2.3.4, ${one}` } });
      const ok = expectSoft(statuses.indexOf(429) === 10 && !!retry, 'MEDIUM', `Per-visitor limit: ${statuses.join(',')} (Retry-After ${retry})`) &&
        expectSoft(spoof.status === 429, 'MEDIUM', `Putting a made-up address first in X-Forwarded-For escaped the limit (${spoof.status})`);
      if (ok) check(`Per visitor: the 11th post in a minute gets 429 with Retry-After ${retry}s; a made-up first X-Forwarded-For hop doesn't reset it (${spoof.status})`);
    });
    await step('hourly cap', null, async () => {
      await sql.query(`UPDATE website_forms SET hourly_cap = GREATEST(hour_count, 0) + 1 WHERE account_id = $1`, [acct()]);
      const first = await postForm(formKey, { name: 'Cap One', phone: '9833100040' });
      const second = await postForm(formKey, { name: 'Cap Two', phone: '9833100041' });
      const kabirId = (await contactByPhone(KABIR.wa))!.id;
      const kabirCards = await countOf(`SELECT count(*) n FROM deals WHERE contact_id = $1`, [kabirId]);
      await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [acct()]);
      const known = await postForm(formKey, { name: 'Kabir again', phone: KABIR.phone, message: 'Hi again from the site' });
      const kabirCardsPast = await countOf(`SELECT count(*) n FROM deals WHERE contact_id = $1`, [kabirId]);
      const r2 = second.status === 429 ? second.headers.get('retry-after') : null;
      const one = await contactByPhone('919833100040');
      const two = await contactByPhone('919833100041');
      await sql.query(`UPDATE website_forms SET hourly_cap = 200 WHERE account_id = $1`, [acct()]);
      // Round 3 (H1): a known person uses a slot too, so past the cap
      // they wait like anyone; with room again they get through.
      const knownLater = await postForm(formKey, { name: 'Kabir again', phone: KABIR.phone, message: 'Hi again from the site, a bit later' });
      note(`Hourly cap (set to one more): first new ${first.status}, second new ${second.status} (Retry-After ${r2}), known person ${known.status} (cards ${kabirCards} → ${kabirCardsPast}); with room again ${knownLater.status}`);
      const ok = expectSoft(first.status === 200 && !!one, 'MEDIUM', `Under the hourly cap a new person was refused (${first.status})`) &&
        expectSoft(second.status === 429 && !two, 'HIGH', `Past the hourly cap a new person was still saved (${second.status}, saved ${!!two})`);
      mustHold(known.status === 429 && kabirCardsPast === kabirCards, 'HIGH', `Past the cap a known person (Kabir) still got through (${known.status}, cards ${kabirCards} → ${kabirCardsPast})`);
      mustHold(knownLater.status === 200, 'MEDIUM', `With room again a known person (Kabir) was refused (${knownLater.status})`);
      if (ok) check(`Hourly cap: with one slot left the next new person is saved, the one after gets 429 (Retry-After ${r2}s) and is not saved; round 3: a known person (Kabir) past the cap gets 429 too and nothing is written, and gets through (${knownLater.status}) once there is room`);
    });
  }, T);
});

// ---------------------------------------------------------------- returning people

describe('returning people keep their first source; each new card takes its channel', () => {
  it('Kabir (Added by hand) sent the website form while past the cap test; then taps an ad later', async () => {
    await step('Kabir via the form and an ad', null, async () => {
      const c = (await contactByPhone(KABIR.wa))!;
      let ds = await poll(() => dealsOf(c.id), (x) => x.length >= 1, 8000);
      const formCard = ds.find((d) => d.lead_source === 'website');
      const okForm = expectSoft(
        c.lead_source === 'manual' && !!formCard && c.name === KABIR.name,
        'HIGH',
        `Kabir (Added by hand) sent the website form: contact ${c.lead_source} "${c.name}", cards ${JSON.stringify(ds.map((d) => d.lead_source))}`,
      );
      ids.kabirWebDeal = formCard?.id ?? '';
      const told = (await sql.query(`SELECT title FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [c.id])).rows.map((r) => r.title as string);
      expectSoft(told.length > 0 && told.every((t) => t === KABIR.name), 'LOW', `Website lead notification for a known person titled ${JSON.stringify(told)} (expected the CRM's name "${KABIR.name}")`);
      // Closed 10 days ago: a card closed in the last 7 days isn't reopened by a new message (by design).
      // Two steps: the closed_at stamp trigger runs only on a status change, so back-date it afterwards.
      if (formCard) {
        await sql.query(`UPDATE deals SET status = 'lost', stage_id = s.id FROM pipeline_stages s WHERE deals.id = $1 AND s.pipeline_id = deals.pipeline_id AND s.stage_key = 'lost'`, [formCard.id]);
        await sql.query(`UPDATE deals SET closed_at = now() - interval '10 days', updated_at = now() - interval '10 days' WHERE id = $1`, [formCard.id]);
        const closed = (await sql.query(`SELECT status, closed_at < now() - interval '9 days' AS old FROM deals WHERE id = $1`, [formCard.id])).rows[0];
        note(`Kabir's website card set to ${closed?.status}, closed more than 9 days ago: ${closed?.old}`);
      }
      expectSoft((await waMessage(KABIR.wa, KABIR.name, 'Saw your ad', { id: '120200000077', headline: KABIR.ad })) === 200, 'MEDIUM', 'Ad webhook refused');
      ds = await poll(() => dealsOf(c.id), (x) => x.some((d) => d.lead_source === 'meta_ad'));
      const adCard = ds.find((d) => d.lead_source === 'meta_ad');
      ids.kabirAdDeal = adCard?.id ?? '';
      const after = (await contactByPhone(KABIR.wa))!;
      const okAd = expectSoft(!!adCard && adCard.lead_source_detail.ad_name === KABIR.ad && after.lead_source === 'manual' && !after.lead_source_detail.ad_name, 'HIGH', `Kabir's ad: cards ${JSON.stringify(ds.map((d) => [d.lead_source, d.lead_source_detail]))}, contact ${after.lead_source} ${JSON.stringify(after.lead_source_detail)}`);
      if (okForm && okAd) check(`Kabir Rao (Added by hand): the website form opened a Website card (his name unchanged, notification titled with the CRM's name); after that card was lost 10 days ago, an ad message opened a Meta ad card "${KABIR.ad}"; his contact stays Added by hand with no ad detail`);
    });
  }, T);

  it('Asha: new from a Meta ad; Wasim (WhatsApp) messages again while his card is open (no second card)', async () => {
    await step('Asha and Wasim', null, async () => {
      expectSoft((await waMessage(ASHA.wa, ASHA.name, 'Hi! Saw the shred ad', { id: '120200000088', headline: ASHA.ad })) === 200, 'MEDIUM', 'Ad webhook refused');
      const c = await poll(() => contactByPhone(ASHA.wa), (x) => !!x && x.lead_source === 'meta_ad', 20_000);
      ids.asha = c?.id ?? '';
      const d = c ? await poll(() => dealsOf(c.id), (x) => x.length > 0) : [];
      ids.ashaDeal = d[0]?.id ?? '';
      const okA = expectSoft(!!c && c.lead_source_detail.ad_name === ASHA.ad && d[0]?.lead_source === 'meta_ad', 'HIGH', `Asha from an ad: contact ${JSON.stringify(c)}, cards ${JSON.stringify(d)}`);
      expectSoft((await waMessage(WASIM.phone.slice(1), WASIM.name, 'Any update?')) === 200, 'MEDIUM', 'Webhook refused');
      await new Promise((r) => setTimeout(r, 2000));
      const wd = await dealsOf(ids.wasim);
      const okW = expectSoft(wd.length === 1 && wd[0].lead_source === 'whatsapp', 'MEDIUM', `Wasim's second message changed his cards: ${JSON.stringify(wd)}`);
      if (okA && okW) check(`Asha Menon from the ad "${ASHA.ad}": contact and card Meta ad with the headline; Wasim messaging again while his card is open adds no card`);
    });
  }, T);
});

// ---------------------------------------------------------------- by hand, import, API

describe('Added by hand, Imported, the public API', () => {
  it('Add Contact → Added by hand; CSV import → Imported; an imported person messages → WhatsApp card', async () => {
    const p = await newPage(people.owner);
    await step('Add Contact', p, async () => {
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(KABIR.name).waitFor({ timeout: 20_000 });
      await settle(p);
      await p.getByRole('button', { name: 'Add Contact' }).first().click();
      const form = p.getByRole('dialog').filter({ hasText: 'Add Contact' });
      await form.waitFor({ timeout: 10_000 });
      await form.getByPlaceholder('Jane Doe').fill(HARI.name);
      await form.getByPlaceholder('+1234567890').fill(HARI.phone);
      await form.getByPlaceholder('+1234567890').blur();
      await p.waitForTimeout(700);
      await form.getByRole('button', { name: 'Create', exact: true }).click();
      const c = await poll(() => contactByPhone(HARI.wa), (x) => !!x, 10_000);
      ids.hari = c?.id ?? '';
      const chip = await poll(
        () => contactsTable(p).locator('tr', { hasText: HARI.name }).locator('[data-lead-source]').innerText().catch(() => ''),
        (t) => t !== '',
      );
      if (expectSoft(c?.lead_source === 'manual' && chip === SRC.manual, 'MEDIUM', `Add Contact saved source ${c?.lead_source}, chip "${chip}"`)) check(`Contacts › Add Contact: ${HARI.name} saved with source "Added by hand" (chip and database)`);
    });
    await step('CSV import', p, async () => {
      await p.getByRole('button', { name: 'Import', exact: true }).click();
      const modal = p.getByRole('dialog');
      await modal.locator('input[type="file"]').setInputFiles({
        name: 'clients.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`phone,name\n${ISHA.phone},${ISHA.name}\n${JAI.phone},${JAI.name}\n+${ASHA.wa},Asha Again\n`),
      });
      await modal.getByRole('button', { name: /^Import \d+ contact/ }).click();
      await modal.getByText('Import complete').waitFor({ timeout: 20_000 });
      await snap(p, 'owner', 'import-complete', 'CSV import of 3 rows (one already a contact) complete');
      await modal.getByRole('button', { name: 'Close' }).first().click();
      const isha = await poll(() => contactByPhone(ISHA.wa), (x) => !!x);
      ids.isha = isha?.id ?? '';
      const jai = await contactByPhone(JAI.phone.slice(1));
      const asha = await contactByPhone(ASHA.wa);
      if (expectSoft(isha?.lead_source === 'import' && jai?.lead_source === 'import' && asha?.lead_source === 'meta_ad' && asha?.name === ASHA.name, 'MEDIUM', `Import: Isha ${isha?.lead_source}, Jai ${jai?.lead_source}, Asha ${asha?.lead_source} "${asha?.name}"`)) {
        check('CSV import: Isha and Jai saved as "Imported"; Asha (already a contact from the ad) is skipped and stays Meta ad with her name');
      }
    });
    await step('imported person messages on WhatsApp', p, async () => {
      expectSoft((await waMessage(ISHA.wa, ISHA.name, 'Hello, I got your number from a friend')) === 200, 'MEDIUM', 'Webhook refused');
      const d = await poll(() => dealsOf(ids.isha), (x) => x.length > 0);
      ids.ishaDeal = d[0]?.id ?? '';
      const c = await contactByPhone(ISHA.wa);
      if (expectSoft(d[0]?.lead_source === 'whatsapp' && c?.lead_source === 'import', 'HIGH', `Imported Isha's WhatsApp message: card ${d[0]?.lead_source}, contact ${c?.lead_source}`)) {
        check('Isha (Imported) sends a WhatsApp message: a new Opportunity card with source WhatsApp; her contact stays Imported');
      }
    });
    await step('cards by hand on a custom board take the contact\'s source', p, async () => {
      for (const [title, who] of [['R2 Hari 10-pack', HARI.name], ['R2 Isha trial', ISHA.name]] as const) {
        await p.goto(`${app()}/boards?board=${ptBoard}`);
        await p.getByTestId('pipeline-add-deal').click();
        const s = sheet(p);
        await s.getByPlaceholder('Card title').fill(title);
        await s.getByPlaceholder('Search contacts by name or phone').fill(who.split(' ')[0]);
        await s.locator('select').first().selectOption({ label: who });
        await p.waitForTimeout(500);
        await s.getByRole('button', { name: 'Add card', exact: true }).click();
        await poll(async () => (await sql.query(`SELECT id FROM deals WHERE title = $1 AND pipeline_id = $2`, [title, ptBoard])).rows.length, (n) => n > 0);
      }
      const rows = (await sql.query(`SELECT title, lead_source FROM deals WHERE pipeline_id = $1 ORDER BY title`, [ptBoard])).rows;
      await p.goto(`${app()}/boards?board=${ptBoard}`);
      await pipeBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
      const chips = (await boardCards(p, 'pipeline-board')).map((c) => c.label).sort();
      await snap(p, 'owner', 'custom-board-chips', 'Personal training: Hari\'s card "Added by hand", Isha\'s "Imported"');
      if (expectSoft(same(rows.map((r) => r.lead_source), ['manual', 'import']) && same(chips, [SRC.manual, SRC.import].sort()), 'MEDIUM', `Custom board cards: ${JSON.stringify(rows)}, chips ${JSON.stringify(chips)}`)) {
        check('Cards added by hand on a custom board take their contact\'s source: Hari "Added by hand", Isha "Imported" (chips and database)');
      }
    });
    await p.context().close();
  }, T);

  it('public API POST /api/v1/contacts: default, validation, existing contact', async () => {
    await step('public API', null, async () => {
      const a = await api({ phone: '+919833100050', name: 'Api Default' });
      const b = await api({ phone: '+919833100051', lead_source: 'WEBSITE' });
      const c = await api({ phone: '+919833100052', lead_source: 7 });
      const d = await api({ phone: '+919833100053', lead_source: 'referral', lead_source_detail: 'not an object' });
      const e = await api({ phone: '+919833100054', lead_source: 'website', lead_source_detail: { utm_source: 'x'.repeat(5000), page_url: 'javascript:alert(1)', extra: 1 } });
      const f = await api({ phone: `+${ASHA.wa}`, lead_source: 'import' });
      const g = await api({ phone: '+919833100055', lead_source: null });
      const eRow = await contactByPhone('919833100054');
      const dRow = await contactByPhone('919833100053');
      const res = { default: [a.status, a.source], upper: [b.status, b.body?.error ?? b.source], number: [c.status, c.source], detailString: [d.status, d.source, dRow?.lead_source_detail], longDetail: [e.status, eRow?.lead_source_detail ? Object.fromEntries(Object.entries(eRow.lead_source_detail).map(([k, v]) => [k, String(v).length > 40 ? `${String(v).length} chars` : v])) : null], existing: [f.status, f.source], nullSource: [g.status, g.source] };
      note(`API answers: ${JSON.stringify(res)}`);
      const ok =
        expectSoft(a.status === 201 && a.source === 'other', 'MEDIUM', `API with no lead_source: ${a.status} ${a.source} (expected 201 other)`) &&
        expectSoft(b.status === 400 && c.status === 400, 'LOW', `API with lead_source "WEBSITE" or 7: ${b.status}/${c.status} (expected 400)`) &&
        expectSoft(!(await contactByPhone('919833100051')) && !(await contactByPhone('919833100052')), 'MEDIUM', 'A refused API post saved a contact') &&
        expectSoft(f.source === 'meta_ad' && (await contactByPhone(ASHA.wa))?.lead_source === 'meta_ad', 'HIGH', `API post for an existing contact changed her source (${f.source})`) &&
        expectSoft(g.status === 201 && g.source === 'other', 'LOW', `API lead_source null: ${g.status} ${g.source}`) &&
        expectSoft(!!eRow && String(eRow.lead_source_detail.utm_source ?? '').length <= 300 && !('extra' in eRow.lead_source_detail), 'LOW', `API detail not cleaned: ${JSON.stringify(res.longDetail)}`);
      mustHold(!!eRow && !('page_url' in eRow.lead_source_detail), 'LOW', `The public API kept lead_source_detail.page_url ${JSON.stringify(eRow?.lead_source_detail.page_url)} (only http(s) addresses are kept)`);
      check('Round 3: the public API drops a page_url that is not an http(s) address ("javascript:alert(1)")');
      if (ok) check(`Public API: no lead_source → 201 "other"; null → "other"; "WEBSITE" and 7 → 400 with nothing saved; a non-object detail is ignored (${JSON.stringify(dRow?.lead_source_detail)}); a 5000-char utm_source is cut to 300 and unknown keys dropped; posting an existing contact (Asha) with "import" leaves her Meta ad`);
    });
  }, T);
});

// ---------------------------------------------------------------- chips for every source

describe('chips for every source', () => {
  it('Opportunity board and Contacts (owner, laptop, dark): every source with its own words; Referral and Other details', async () => {
    const p = await newPage(people.owner);
    await step('chips everywhere', p, async () => {
      await p.goto(`${app()}/boards`);
      await oppBoard(p).locator(`[data-card-id="${ids.noorDeal}"]`).waitFor({ timeout: 20_000 });
      await settle(p);
      const cards = await boardCards(p, 'opportunity-board');
      const wrongLabel = cards.filter((c) => c.source !== 'none' && c.label !== SRC[c.source]);
      const onBoard = [...new Set(cards.map((c) => c.source))].sort();
      await snap(p, 'owner', 'board-all-chips', `Opportunity board: chips ${onBoard.join(', ')}`);
      expectSoft(wrongLabel.length === 0 && !onBoard.includes('none'), 'MEDIUM', `Board chips with wrong words or missing: ${JSON.stringify(wrongLabel)} ${onBoard.join(',')}`);
      for (const s of ['whatsapp', 'meta_ad', 'website', 'referral', 'other']) expectSoft(onBoard.includes(s), 'MEDIUM', `No ${s} card shows on the Opportunity board (${onBoard.join(', ')})`);
      const pointerBad = await notPointer(p, '[data-testid="opportunity-board"] [data-card-id]');
      expectSoft(pointerBad.length === 0, 'LOW', `Opportunity cards' controls without the hand cursor: ${pointerBad.slice(0, 5).join('; ')}`);

      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(ISHA.name).waitFor({ timeout: 20_000 });
      const rows = await contactRows(p);
      const inContacts = [...new Set(rows.map((r) => r.split('=').pop()!))].sort();
      const labels = await contactsTable(p).locator('[data-lead-source]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-lead-source'), (e.textContent ?? '').trim()]));
      const bad = labels.filter(([s, l]) => SRC[s ?? ''] !== l);
      await snap(p, 'owner', 'contacts-all-chips', `Contacts: chips ${inContacts.join(', ')}`);
      const needed = ['whatsapp', 'meta_ad', 'website', 'referral', 'manual', 'import', 'other'];
      const ok = expectSoft(needed.every((s) => inContacts.includes(s)) && bad.length === 0, 'MEDIUM', `Contacts chips: ${inContacts.join(', ')}; wrong words ${JSON.stringify(bad)}`);
      // Each chip's tooltip names the source and detail.
      const zoeTitle = await contactsTable(p).locator('tr', { hasText: ZOE.name }).locator('[data-lead-source]').getAttribute('title');
      expectSoft(zoeTitle === 'Lead source: Other · Yoga studio flyer', 'LOW', `Zoe's chip tooltip reads "${zoeTitle}"`);

      await openContact(p, LINA.name);
      const lina = await poll(() => sheet(p).getByTestId('lead-source-field').innerText(), (t) => t.includes('Referred by'));
      await snap(p, 'owner', 'contact-referral', `Lina's contact: "${lina.replace(/\s+/g, ' ')}"`);
      await p.goto(`${app()}/boards`);
      await openOppCard(p, ids.noorDeal);
      const noor = await poll(() => p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText(), (t) => t.includes('Referred by'));
      await snap(p, 'owner', 'card-referrer-deleted', `Noor's card (referrer deleted): "${noor.replace(/\s+/g, ' ')}"`);
      await p.keyboard.press('Escape');
      await openOppCard(p, ids.priyaDeal);
      const web = await p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText();
      await snap(p, 'owner', 'card-website-detail', `Priya's website card: "${web.replace(/\s+/g, ' ')}"`);
      const okD =
        expectSoft(/Referral[\s\S]*Referred by Kabir Rao · Gym buddy/.test(lina), 'MEDIUM', `Lina's referral reads "${lina}"`) &&
        expectSoft(/Referral[\s\S]*Referred by another contact/.test(noor), 'MEDIUM', `Noor's (deleted referrer) reads "${noor}"`) &&
        expectSoft(/Website[\s\S]*\/plans · jan-shred/.test(web), 'LOW', `Priya's website card detail reads "${web}"`);
      if (ok && okD) check(`Chips: the Opportunity board shows ${onBoard.map((s) => SRC[s]).join(', ')}; Contacts shows all seven (${needed.map((s) => SRC[s]).join(', ')}) each with its own words; Referral reads "Referred by Kabir Rao · Gym buddy", a deleted referrer "Referred by another contact"; Other "Yoga studio flyer"; Website "${web.split('\n').pop()}"`);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- editing by hand + Activity

describe('editing the source by hand, and the card Activity', () => {
  it('owner changes a contact (Contacts panel); the card Activity shows it with the owner as actor', async () => {
    const p = await newPage(people.owner);
    await step('owner edits a contact', p, async () => {
      await openContact(p, WASIM.name);
      await sheet(p).getByRole('button', { name: 'Change lead source' }).click();
      const pointerBad = await notPointer(p, '[data-testid="lead-source-editor"]');
      expectSoft(pointerBad.length === 0, 'LOW', `Editor controls without the hand cursor: ${pointerBad.join('; ')}`);
      await editSource(p, 'Referral', { referrer: KABIR.name, note: 'Brother-in-law' });
      const field = await poll(() => sheet(p).getByTestId('lead-source-field').innerText(), (t) => t.includes('Referred by'));
      const c = await poll(() => contactByPhone(WASIM.phone.slice(1)), (x) => x?.lead_source === 'referral');
      const deal = (await dealsOf(ids.wasim))[0];
      await snap(p, 'owner', 'contact-edited', `Wasim's contact changed to Referral: "${field.replace(/\s+/g, ' ')}"`);
      // The list row behind the panel.
      await p.keyboard.press('Escape');
      const rowChip = await poll(
        () => contactsTable(p).locator('tr', { hasText: WASIM.name }).locator('[data-lead-source]').innerText().catch(() => ''),
        (t) => t === SRC.referral,
        3000,
      );
      await snap(p, 'owner', 'contacts-row-updated', `Round 3: Contacts list right after the panel edit: the row reads "${rowChip}"`);
      mustHold(rowChip === SRC.referral, 'LOW', `After changing a contact's lead source in the Contacts panel (WhatsApp → Referral), the row in the list behind still shows "${rowChip}" when the panel closes`);
      const okSave = expectSoft(c?.lead_source === 'referral' && c.lead_source_detail.referred_by_contact_id === ids.kabir && deal.lead_source === 'whatsapp', 'HIGH', `Contact edit saved ${JSON.stringify(c?.lead_source_detail)} / card ${deal.lead_source}`);

      await p.goto(`${app()}/boards`);
      await openOppCard(p, ids.wasimDeal);
      await p.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await poll(() => lineTexts(p), (l) => l.some((t) => t.includes('lead source')));
      note(`Wasim's card Activity: ${lines.join(' | ')}`);
      await snap(p, 'owner', 'activity-contact-edit', 'Wasim\'s card Activity after his contact was changed');
      const hit = lines.find((t) => /changed the lead source from WhatsApp to Referral/.test(t));
      if (okSave && expectSoft(!!hit && hit.startsWith(NAMES.owner), 'MEDIUM', `Card Activity after the contact edit: ${JSON.stringify(lines)}`)) {
        check(`Owner changed Wasim's contact from WhatsApp to Referral (Kabir Rao, "Brother-in-law") in the Contacts panel; his card keeps WhatsApp; the card's Activity reads "${hit}"`);
      }
    });
    await p.context().close();
  }, T);

  it('admin changes a card on a filtered board; Activity names the admin; the contact keeps its source', async () => {
    const p = await newPage(people.admin, { scheme: 'light' });
    await step('admin edits a card', p, async () => {
      await p.goto(`${app()}/boards?source=meta_ad`);
      await openOppCard(p, ids.ashaDeal);
      const sheetEl = p.getByTestId('enquiry-detail');
      await sheetEl.getByRole('button', { name: 'Change lead source' }).click();
      await editSource(p, 'Other', { note: 'Met at the expo' });
      const d = await poll(async () => (await sql.query(`SELECT lead_source, lead_source_detail FROM deals WHERE id = $1`, [ids.ashaDeal])).rows[0], (r) => r.lead_source === 'other');
      await p.waitForTimeout(800);
      const sheetOpen = await sheetEl.isVisible().catch(() => false);
      const cardShown = await oppBoard(p).locator(`[data-card-id="${ids.ashaDeal}"]`).count();
      const outside = await poll(() => sheetEl.getByTestId('enquiry-outside-filter').innerText().catch(() => ''), (t) => t !== '', 8000);
      // Round 3 (T7): a filtered board says which cards it shows.
      const closedNote = await p.getByTestId('board-source-closed-note').innerText().catch(() => '');
      mustHold(closedNote.includes('Shows open cards and cards closed in the last 30 days.'), 'LOW', `The filtered board doesn't say which cards it shows (reads "${closedNote}")`);
      await snap(p, 'admin', 'edit-on-filtered-board', `Asha's card changed to Other while the board is filtered to Meta ad (sheet open: ${sheetOpen}, card still listed: ${cardShown > 0})`);
      note(`Editing a card on a board filtered to its old source: sheet still open ${sheetOpen}; card still listed ${cardShown > 0}`);
      mustHold(sheetOpen, 'LOW', 'On a board filtered to a source (e.g. Meta ad), changing a card\'s lead source in its sheet closes the sheet straight away. Steps: /boards?source=meta_ad, open a card, Change lead source → Other, Save.');
      mustHold(
        outside.includes('This card is no longer from Meta ad, so it leaves this filtered board when you close it.'),
        'LOW',
        `The sheet doesn't say the card no longer matches the filter (reads "${outside}")`,
      );
      check(`Round 3: on the board filtered to Meta ad the sheet stays open after the change, saying "${outside}"`);
      await p.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await poll(() => lineTexts(p), (l) => l.some((t) => t.includes('lead source')));
      await snap(p, 'admin', 'activity-card-edit', 'Asha\'s card Activity: the admin\'s change');
      const hit = lines.find((t) => /changed the lead source from Meta ad to Other/.test(t));
      const created = lines.find((t) => /created the card/.test(t));
      const c = await contactByPhone(ASHA.wa);
      note(`Asha's card Activity: ${lines.join(' | ')}`);
      const ok =
        expectSoft(d.lead_source_detail.note === 'Met at the expo' && c?.lead_source === 'meta_ad', 'HIGH', `Card edit saved ${JSON.stringify(d)}; contact ${c?.lead_source}`) &&
        expectSoft(!!hit && hit.startsWith(NAMES.admin), 'MEDIUM', `Asha's card Activity: ${JSON.stringify(lines)}`) &&
        expectSoft(!!created && /created the card from a Meta ad/.test(created), 'LOW', `Asha's created line: "${created}"`);
      if (ok) check(`Admin changed Asha's card (Meta ad) to Other "Met at the expo" on a board filtered to Meta ad; her contact stays Meta ad; Activity reads "${hit}" and "${created}"`);
      if (d.lead_source_detail.ad_name) note(`After the change to Other the card still keeps ad_name "${d.lead_source_detail.ad_name}" (by design: automatic detail is kept so a wrong guess can be put back)`);
    });
    await p.context().close();
  }, T);

  it('agent changes a card it can see (note only); viewer sees no change button anywhere; the database agrees', async () => {
    const a = await newPage(people.agent);
    await step('agent edits a note', a, async () => {
      await a.goto(`${app()}/boards`);
      await openOppCard(a, ids.linaDeal);
      await a.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).click();
      const editor = a.getByTestId('lead-source-editor');
      await editor.getByPlaceholder('Where did they hear about you?').fill('Gym buddy from Bandra');
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      const d = await poll(async () => (await sql.query(`SELECT lead_source, lead_source_detail FROM deals WHERE id = $1`, [ids.linaDeal])).rows[0], (r) => r.lead_source_detail.note === 'Gym buddy from Bandra');
      await a.getByTestId('enquiry-tab-activity').click();
      const lines = await poll(() => lineTexts(a), (l) => l.some((t) => t.includes('lead source')));
      await snap(a, 'agent', 'activity-detail-edit', 'Lina\'s card: the agent changed only the note');
      const hit = lines.find((t) => /changed the lead source details/.test(t));
      if (expectSoft(d.lead_source === 'referral' && d.lead_source_detail.referred_by_contact_id === ids.kabir && !!hit && hit.startsWith(NAMES.agent), 'MEDIUM', `Agent note edit: ${JSON.stringify(d)}; Activity ${JSON.stringify(lines)}`)) {
        check(`Agent changed only the note on Lina's card (referrer kept); Activity reads "${hit}"`);
      }
      const hidden = await people.agent.db.from('deals').update({ lead_source: 'other' }).eq('id', ids.ashaDeal).select('id');
      const stillOther = (await sql.query(`SELECT lead_source_detail FROM deals WHERE id = $1`, [ids.ashaDeal])).rows[0];
      expectSoft(!hidden.data || (hidden.data as unknown[]).length === 0, 'HIGH', `The agent changed a card it can't see (Asha's) through the data API`);
      note(`Agent update of a hidden card: ${JSON.stringify(hidden.data)} ${hidden.error?.message ?? ''}; detail now ${JSON.stringify(stillOther.lead_source_detail)}`);
    });
    await a.context().close();

    const v = await newPage(people.viewer);
    await step('viewer has no change control', v, async () => {
      await v.goto(`${app()}/boards`);
      await openOppCard(v, ids.zoeDeal);
      const onCard = await v.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).count();
      const chipCard = await v.getByTestId('enquiry-detail').locator('[data-lead-source]').count();
      await snap(v, 'viewer', 'card-no-edit', 'Viewer: Zoe\'s card shows the source, no change button');
      await openContact(v, ZOE.name);
      const onContact = await sheet(v).getByRole('button', { name: 'Change lead source' }).count();
      await v.goto(`${app()}/inbox?c=${ids.wasimChat}`);
      await v.getByTestId('lead-source-field').first().waitFor({ timeout: 20_000 }).catch(() => {});
      const inInbox = await v.getByTestId('lead-source-field').count();
      const onInbox = await v.getByRole('button', { name: 'Change lead source' }).count();
      await snap(v, 'viewer', 'inbox-no-edit', 'Viewer: the Inbox contact panel shows the source, no change button');
      const dbTry = await people.viewer.db.from('deals').update({ lead_source: 'website' }).eq('id', ids.zoeDeal).select('id');
      const dbTryC = await people.viewer.db.from('contacts').update({ lead_source: 'website' }).eq('id', ids.zoe).select('id');
      const zoeNow = (await sql.query(`SELECT lead_source FROM deals WHERE id = $1`, [ids.zoeDeal])).rows[0].lead_source;
      const zoeC = (await contactByPhone(ZOE.phone.slice(1)))?.lead_source;
      const ok =
        expectSoft(onCard === 0 && onContact === 0 && onInbox === 0, 'HIGH', `Viewer sees a Change lead source button (card ${onCard}, contact ${onContact}, inbox ${onInbox})`) &&
        expectSoft(chipCard > 0, 'LOW', `Viewer doesn't see the source chip on the card (${chipCard})`) &&
        expectSoft(zoeNow === 'other' && zoeC === 'other', 'HIGH', `The viewer changed a source through the data API (card ${zoeNow}, contact ${zoeC}; ${JSON.stringify([dbTry.data, dbTryC.data])})`);
      note(`Viewer Inbox contact panel: lead source field shown ${inInbox}`);
      if (ok) check(`Viewer: sees the chip on the card${inInbox ? ', the contact and the Inbox panel' : ' and the contact'}, with no change button on any; a direct data API update of the card or contact is refused`);
    });
    await v.context().close();
  }, T);

  it('cards the website form made: Activity actor is "Website form"', async () => {
    const p = await newPage(people.owner);
    await step('website form actor', p, async () => {
      const results: string[] = [];
      for (const [name, deal] of [[PRIYA.name, ids.priyaDeal], [KABIR.name, ids.kabirWebDeal]] as const) {
        if (!deal) continue;
        await p.goto(`${app()}/boards`);
        const visible = await oppBoard(p).locator(`[data-card-id="${deal}"]`).count().catch(() => 0);
        if (!visible) await p.waitForTimeout(2000);
        await openOppCard(p, deal);
        await p.getByTestId('enquiry-tab-activity').click();
        await activityLines(p).first().waitFor({ timeout: 15_000 });
        const lines = await lineTexts(p);
        const created = lines.find((t) => /created the card/.test(t)) ?? '';
        results.push(`${name}: "${created}"`);
        if (name === PRIYA.name) await snap(p, 'owner', 'activity-website-form', `${name}'s card Activity: "${created}"`);
        expectSoft(created === 'Website form created the card from the website form', 'MEDIUM', `${name}'s website card Activity starts "${created}" (expected "Website form created the card from the website form"); all lines ${JSON.stringify(lines)}`);
        if (name === PRIYA.name) expectSoft(!lines.some((t) => /^System\b/.test(t)), 'LOW', `${name}'s website card Activity has a line by "System": ${JSON.stringify(lines)}`);
      }
      check(`Website-form cards in Activity: ${results.join('; ')}`);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- notifications

describe('website lead notifications', () => {
  it('owner and admin see "New website lead"; agent and viewer don\'t; it opens the board filtered to Website', async () => {
    for (const who of ROLES) {
      const p = await newPage(people[who], { phone: who === 'admin' });
      await step(`${who} notifications`, p, async () => {
        await p.goto(`${app()}/notifications`);
        await settle(p);
        const item = p.getByText(`New website lead: ${PRIYA.name}`, { exact: true }).first();
        const shown = await item.waitFor({ timeout: who === 'owner' || who === 'admin' ? 20_000 : 4000 }).then(() => true, () => false);
        await snap(p, who, 'notifications', `${NAMES[who]}: Notifications (${shown ? 'website lead shown' : 'no website lead'})`);
        if (who === 'owner' || who === 'admin') {
          if (!expectSoft(shown, 'MEDIUM', `${who} doesn't see "New website lead: ${PRIYA.name}" on Notifications`)) return;
          const body = await p.locator('main').innerText();
          expectSoft(body.includes(PRIYA.msg), 'LOW', `${who}'s website lead notification doesn't show the message`);
          const bad = await notPointer(p, 'main');
          expectSoft(bad.length === 0, 'LOW', `Notifications items without the hand cursor (${who}): ${bad.slice(0, 4).join('; ')}`);
          if (who === 'admin') {
            const small = await smallTargets(p, 'main');
            note(`Phone notifications under 44px (admin): ${small.join('; ') || 'none'}`);
          }
          await item.click();
          const went = await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'website', { timeout: 15_000 }).then(() => true, () => false);
          await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 15_000 }).catch(() => {});
          await snap(p, who, 'notification-opened', `${NAMES[who]}: the website lead opened ${p.url().replace(app(), '')}`);
          if (expectSoft(went, 'LOW', `${who}: the website lead notification opened ${p.url().replace(app(), '')}, not /boards?source=website`)) {
            check(`${NAMES[who]} (${who}${who === 'admin' ? ', phone' : ''}): Notifications shows "New website lead: ${PRIYA.name}" with the message; tapping it opens /boards?source=website`);
          }
        } else if (expectSoft(!shown, 'HIGH', `${who} sees the website lead notification`)) {
          check(`${NAMES[who]} (${who}): no website lead notification`);
        }
      });
      await p.context().close();
    }
  }, T);
});

// ---------------------------------------------------------------- key rotation

describe('a new form code', () => {
  it('admin makes a new code: the old one stops at once, the site list stays, the new one works', async () => {
    const p = await newPage(people.admin);
    await step('rotate', p, async () => {
      await p.goto(`${app()}/settings?tab=deals`);
      const card = p.getByTestId('website-form-card');
      await card.waitFor({ timeout: 20_000 });
      await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => t.includes(formKey));
      // Warm the old key's cache with a good post first, so "at once" is really tested.
      const warm = await postForm(formKey, { name: 'Warm Up', phone: '9833100060' });
      await card.getByRole('button', { name: 'Make a new form code' }).click();
      await card.getByText('The current code stops working at once.', { exact: false }).waitFor({ timeout: 10_000 });
      await card.getByRole('button', { name: 'Make new code' }).click();
      const next = await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => !t.includes(formKey) && /wf_[0-9a-f]{32}/.test(t));
      oldSnippet = snippet;
      const oldKey = formKey;
      snippet = next;
      formKey = next.match(/wf_[0-9a-f]{32}/)![0];
      await snap(p, 'admin', 'rotated', 'Admin made a new form code; the allowed site stays');
      const oldPost = await postForm(oldKey, { name: 'Old Key', phone: '9833100061' });
      const oldSpam = await postForm(oldKey, { phone: '9833100062', pf_hp_x7: 'x' });
      const origins = await p.getByTestId('website-form-origins').inputValue();
      const v = await newPage(null);
      await v.goto(`${siteOrigin}/old`);
      await sendSnippet(v, { name: 'Old Snippet', phone: '98331 00063' });
      const saidOld = await snippetStatus(v);
      await v.goto(`${siteOrigin}/new`);
      await sendSnippet(v, { name: 'New Snippet', phone: '98331 00064' });
      const saidNew = await snippetStatus(v);
      await snap(v, 'visitor', 'new-code-works', `The site with the new code: "${saidNew}"`);
      await v.context().close();
      note(`Rotation: warm-up ${warm.status}; old key right after: ${oldPost.status}; old key with honeypot: ${oldSpam.status}; old snippet "${saidOld}"; new "${saidNew}"`);
      const ok =
        expectSoft(oldPost.status === 404 && !(await contactByPhone('919833100061')) && !(await contactByPhone('919833100063')), 'HIGH', `The old form code still worked right after a new one was made (${oldPost.status}, snippet "${saidOld}")`) &&
        expectSoft(origins === siteOrigin, 'MEDIUM', `After a new code the site list reads "${origins}"`) &&
        expectSoft(saidNew === THANKS && !!(await poll(() => contactByPhone('919833100064'), (x) => !!x, 8000)), 'HIGH', `The new code didn't work ("${saidNew}")`);
      if (ok) check(`Admin made a new form code (after a warning): the old key answers 404 at once (even with its answer cached by a post a moment before) and the old snippet says "${saidOld}"; the site list stays; the new snippet works`);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- filters

describe('filters', () => {
  it('Boards ?source=: opens pre-set, survives reload, address follows the filter, tabs keep it', async () => {
    const p = await newPage(people.owner);
    await step('boards filter', p, async () => {
      await p.goto(`${app()}/boards?source=referral`);
      await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
      const btn = await p.getByTestId('lead-source-filter').first().innerText();
      const a = await poll(() => boardCards(p, 'opportunity-board'), (c) => c.length > 0 && c.every((x) => x.source === 'referral'));
      await p.reload();
      await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
      const b = await poll(() => boardCards(p, 'opportunity-board'), (c) => c.length > 0);
      await pickFilter(p, 'WhatsApp');
      const url1 = await poll(async () => new URL(p.url()).searchParams.get('source'), (s) => s === 'whatsapp', 8000);
      const c = await poll(() => boardCards(p, 'opportunity-board'), (x) => x.length > 0 && x.every((y) => y.source === 'whatsapp'));
      await snap(p, 'owner', 'board-filter-whatsapp', 'Opportunity filtered to WhatsApp after starting at ?source=referral');
      await p.getByRole('tab', { name: /Personal training/ }).first().click();
      const tabKept = await p.waitForURL((u) => u.searchParams.get('board') === ptBoard && u.searchParams.get('source') === 'whatsapp', { timeout: 10_000 }).then(() => true, () => false);
      const empty = await p.getByTestId('lead-source-filter-empty').innerText().catch(() => '');
      await snap(p, 'owner', 'custom-board-filter-empty', `Personal training with WhatsApp kept: "${empty}"`);
      await pickFilter(p, 'All');
      const cleared = await poll(async () => new URL(p.url()).searchParams.has('source'), (h) => !h, 8000);
      const ok =
        expectSoft(btn.includes('Lead source: Referral') && a.every((x) => x.source === 'referral') && same(a, b), 'MEDIUM', `Boards ?source=referral: button "${btn}", cards ${JSON.stringify(a)} / after reload ${JSON.stringify(b)}`) &&
        expectSoft(url1 === 'whatsapp' && c.every((x) => x.source === 'whatsapp'), 'MEDIUM', `Boards: picking WhatsApp put ?source=${url1}`) &&
        expectSoft(tabKept && empty.includes('No cards from WhatsApp here.'), 'LOW', `Board tab switch: kept ${tabKept}, empty state "${empty}"`) &&
        expectSoft(!cleared, 'LOW', 'Picking All left ?source= in the address');
      if (ok) check(`Boards: /boards?source=referral opens filtered ("${btn}", ${a.length} Referral cards) and stays so after a reload; picking WhatsApp sets ?source=whatsapp; switching to Personal training keeps it and says "No cards from WhatsApp here."; All clears the address`);
    });
    await p.context().close();
  }, T);

  it('Contacts ?source= with search and tags; the count follows the filter', async () => {
    await sql.query(`INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1,$3),($2,$3)`, [ids.priya, ids.isha, ids.vip]);
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('contacts filter', p, async () => {
      await p.goto(`${app()}/contacts?source=import`);
      await contactsTable(p).locator('tr').first().waitFor({ timeout: 20_000 });
      const btn = await poll(() => p.getByTestId('lead-source-filter').first().innerText(), (t) => t.includes('Imported'));
      const a = await poll(() => contactRows(p), (r) => r.length > 0 && r.every((x) => x.endsWith('=import')));
      const sub = await p.getByText(/total contacts/).first().innerText().catch(() => '');
      await p.reload();
      const b = await poll(() => contactRows(p), (r) => r.length > 0);
      await p.getByPlaceholder('Search by name, phone, or email...').fill('Isha');
      const c = await poll(() => contactRows(p), (r) => r.length === 1);
      await p.getByPlaceholder('Search by name, phone, or email...').fill('');
      await p.getByRole('button', { name: /Filter by tags/ }).click();
      await p.getByRole('checkbox', { name: 'Filter by VIP' }).click();
      await p.keyboard.press('Escape');
      const d = await poll(() => contactRows(p), (r) => r.length === 1);
      await pickFilter(p, 'Website');
      const e = await poll(() => contactRows(p), (r) => r.length === 1 && r[0].endsWith('=website'));
      const url = new URL(p.url()).searchParams.get('source');
      await snap(p, 'owner', 'contacts-tag-website', 'Contacts: tag VIP + Website');
      await pickFilter(p, 'Meta ad');
      const f = await poll(() => contactRows(p), (r) => r.length === 0, 8000);
      const emptyText = (await visibleWord(p))?.[0] ?? '';
      await snap(p, 'owner', 'contacts-tag-meta-empty', 'Contacts: tag VIP + Meta ad: no one');
      note(`Contacts filter: ?source=import → ${JSON.stringify(a)} (subtitle "${sub}"); search Isha → ${JSON.stringify(c)}; VIP + import → ${JSON.stringify(d)}; VIP + Website → ${JSON.stringify(e)}; VIP + Meta ad → ${JSON.stringify(f)}`);
      const ok =
        expectSoft(same(a, [`${ISHA.name}=import`, `${JAI.name}=import`]) && same(a, b), 'MEDIUM', `Contacts ?source=import: ${JSON.stringify(a)}, after reload ${JSON.stringify(b)}`) &&
        expectSoft(/\b2\b/.test(sub), 'LOW', `Contacts subtitle with the Imported filter reads "${sub}" (2 shown)`) &&
        expectSoft(same(c, [`${ISHA.name}=import`]) && same(d, [`${ISHA.name}=import`]) && same(e, [`${PRIYA.name}=website`]), 'MEDIUM', `Contacts combined filters: search ${JSON.stringify(c)}, tag ${JSON.stringify(d)}, tag+website ${JSON.stringify(e)}`) &&
        expectSoft(url === 'website', 'LOW', `Contacts address after picking Website: ?source=${url}`) &&
        expectSoft(f.length === 0 && !LOADING_WORDS.test(emptyText), 'LOW', 'Contacts VIP + Meta ad not empty');
      if (ok) check(`Contacts: /contacts?source=import opens with "${btn}" (Isha, Jai; subtitle "${sub}") and keeps it after a reload; + search "Isha" → Isha; + tag VIP → Isha; VIP + Website → Priya (address ?source=website); VIP + Meta ad → no one`);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- Dashboard tile

describe('Dashboard "Leads by source"', () => {
  const RANGES = [1, 7, 30, 90] as const;
  const tiles: Record<string, Record<number, Record<string, string>>> = {};

  /** What the tile should say for `role`: the cards that role's board shows, by age. */
  async function expected(cardIds: string[], all: boolean) {
    const rows = (
      await sql.query(
        all
          ? `SELECT d.id, d.lead_source, d.status, d.created_at FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE p.account_id = $1 AND p.is_enquiries`
          : `SELECT id, lead_source, status, created_at FROM deals WHERE id = ANY($1::uuid[])`,
        all ? [acct()] : [cardIds],
      )
    ).rows as { lead_source: string; status: string; created_at: Date }[];
    const out: Record<number, Record<string, string>> = {};
    for (const r of RANGES) {
      // Start of the period: midnight (India) r-1 days ago.
      const now = new Date();
      const ist = new Date(now.getTime() + 5.5 * 3600_000);
      const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - (r - 1) * 86_400_000 - 5.5 * 3600_000;
      const m: Record<string, { l: number; w: number }> = {};
      for (const d of rows) {
        if (new Date(d.created_at).getTime() < start) continue;
        m[d.lead_source] ??= { l: 0, w: 0 };
        m[d.lead_source].l += 1;
        if (d.status === 'won') m[d.lead_source].w += 1;
      }
      out[r] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, `${v.l}/${v.w}`]).sort());
    }
    return out;
  }

  for (const who of ROLES) {
    it(`${who}: each period matches the cards on the ${who}'s board`, async () => {
      const p = await newPage(people[who], { scheme: who === 'agent' ? 'light' : 'dark' });
      await step(`${who} tile`, p, async () => {
        await p.goto(`${app()}/boards`);
        await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
        await settle(p);
        const cards = await boardCards(p, 'opportunity-board');
        const want = await expected(cards.map((c) => c.id), false);
        const wantAll = who === 'agent' ? null : await expected([], true);
        tiles[who] = {};
        const mismatches: string[] = [];
        for (const r of RANGES) {
          await p.goto(`${app()}/dashboard?range=${r}`);
          await p.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
          await p.waitForTimeout(300);
          const got = leadsOf(await tileRows(p));
          tiles[who][r] = got;
          if (!same(got, want[r])) mismatches.push(`${r} days: tile ${JSON.stringify(got)} vs board ${JSON.stringify(want[r])}${wantAll ? ` (all the account's cards: ${JSON.stringify(wantAll[r])})` : ''}`);
          if (r === 90) {
            await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
            await snap(p, who, 'tile-90', `${NAMES[who]}: Leads by source, 90 days ${JSON.stringify(got)}`);
          }
        }
        note(`${who} tile per period: ${JSON.stringify(tiles[who])}; board-based expectation ${JSON.stringify(want)}`);
        // Round 3 (T7): the tile counts the leads that came in during the
        // period, and its note says the board shows open cards and those
        // closed in the last 30 days, whenever they came in; so for owner,
        // admin and viewer it must equal all the account's cards by age,
        // and any difference from the board is a card closed over 30
        // days ago, which the note explains.
        const tileNote = await p.getByTestId('lead-source-tile-note').innerText().catch(() => '');
        const explained = tileNote.includes("The board shows a source's open cards and those closed in the last 30 days, whenever they came in.");
        if (wantAll) {
          const off = RANGES.filter((r) => !same(tiles[who][r], wantAll[r])).map((r) => `${r} days: tile ${JSON.stringify(tiles[who][r])} vs the account's cards ${JSON.stringify(wantAll[r])}`);
          mustHold(off.length === 0, 'MEDIUM', `${who}: Leads by source doesn't count the leads that came in: ${off.join('; ')}`);
          mustHold(mismatches.length === 0 || explained, 'LOW', `${who}: the tile and the board differ (${mismatches.join('; ')}) and the note doesn't explain it ("${tileNote}")`);
          check(`${NAMES[who]} (${who}): the tile counts every lead that came in for Today, 7, 30 and 90 days (${RANGES.map((r) => `${r}d ${JSON.stringify(tiles[who][r])}`).join('; ')})${mismatches.length ? `; where the board shows fewer (${mismatches.length} periods: cards closed over 30 days ago) the note says so` : ''}`);
        } else {
          mustHold(mismatches.length === 0, 'MEDIUM', `${who}: Leads by source doesn't match the cards: ${mismatches.join('; ')}`);
          check(`${NAMES[who]} (${who}): the tile matches the board's cards for Today, 7, 30 and 90 days: ${RANGES.map((r) => `${r}d ${JSON.stringify(tiles[who][r])}`).join('; ')}`);
        }
      });
      await p.context().close();
    }, T);
  }

  it('the roles agree: admin and viewer see what the owner sees; the agent only theirs', () => {
    const o = JSON.stringify(tiles.owner?.[90]);
    expectSoft(JSON.stringify(tiles.admin?.[90]) === o && JSON.stringify(tiles.viewer?.[90]) === o, 'MEDIUM', `90-day tiles differ: owner ${o}, admin ${JSON.stringify(tiles.admin?.[90])}, viewer ${JSON.stringify(tiles.viewer?.[90])}`);
    const ag = tiles.agent?.[90] ?? {};
    if (expectSoft(Object.keys(ag).every((k) => ['whatsapp', 'referral'].includes(k)), 'HIGH', `The agent's tile counts cards it can't see: ${JSON.stringify(ag)}`)) {
      check(`Roles: admin and viewer tiles equal the owner's (${o}); the agent's counts only its own cards (${JSON.stringify(ag)})`);
    }
  }, T);

  it('rows open the filtered board; the value column shows rupees; pointer and tap sizes', async () => {
    const p = await newPage(people.owner);
    await step('tile rows', p, async () => {
      await p.goto(`${app()}/dashboard?range=90`);
      await p.getByTestId('leads-by-source-other').waitFor({ timeout: 20_000 });
      // The opening screen lifts about a second after the page is ready;
      // the tile can be there under it (round 4: a run measured the splash).
      await p.locator('.pushup-splash').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
      const rows = await tileRows(p);
      const bad = await notPointer(p, '[data-testid="leads-by-source"]');
      expectSoft(bad.length === 0, 'LOW', `Tile rows/links without the hand cursor: ${bad.join('; ')}`);
      expectSoft(rows.other?.value === '₹15,000', 'LOW', `Other's value won reads "${rows.other?.value}" (expected ₹15,000)`);
      const tileNote = await p.getByTestId('lead-source-tile-note').innerText().catch(() => '');
      // Click the row away from the link text (the whole row opens it).
      const row = p.getByTestId('leads-by-source-referral');
      const box = (await row.boundingBox())!;
      // What is under the pointer at a few points of the row (name, bar, numbers).
      const points = { name: 0.04, bar: 0.4, leads: 0.67, clients: 0.8, value: 0.97 };
      const under = await p.evaluate(({ pts, b }) => Object.fromEntries(Object.entries(pts).map(([k, f]) => {
        const el = document.elementFromPoint(b.x + b.width * f, b.y + b.height / 2) as HTMLElement | null;
        const a = el?.closest('a');
        return [k, `${el ? `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}` : 'none'}${a ? ' (inside the link)' : ''} cursor:${el ? getComputedStyle(el).cursor : '-'}${el ? ` class="${String(el.className).slice(0, 80)}"` : ''}`];
      })), { pts: points, b: box });
      note(`Tile row: what is under the pointer: ${JSON.stringify(under)}`);
      await p.mouse.click(box.x + box.width * 0.67, box.y + box.height / 2);
      const went = await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'referral', { timeout: 8000 }).then(() => true, () => false);
      if (!went) await snap(p, 'owner', 'tile-row-number-click', 'Clicked the Referral row on its Leads number: still on the Dashboard');
      mustHold(went, 'MEDIUM', `Dashboard "Leads by source": clicking the row away from the source name (its Leads number) does nothing. Under the pointer: ${JSON.stringify(under)}`);
      mustHold(Object.values(under).every((u) => u.includes('cursor:pointer')), 'LOW', `Not the hand cursor everywhere on a tile row: ${JSON.stringify(under)}`);
      const cards = went ? await poll(() => boardCards(p, 'opportunity-board'), (c) => c.length > 0) : [];
      await snap(p, 'owner', 'tile-row-opened', `The Referral row opened ${p.url().replace(app(), '')}`);
      if (expectSoft(went && cards.every((c) => c.source === 'referral'), 'MEDIUM', `The tile's Referral row/link went to ${p.url().replace(app(), '')}`)) {
        check(`Tile: rows and links show the hand cursor; Other's value won reads ${rows.other?.value}; the Referral row opens /boards?source=referral with only Referral cards; note: "${tileNote}"`);
      }
    });
    await p.context().close();
  }, T);

  it('shimmer while loading, no loading words (Dashboard, Boards, Contacts)', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('shimmer', p, async () => {
      let hold = true;
      await p.route('**/api/data**', async (route) => {
        if (hold) await new Promise((r) => setTimeout(r, 3500));
        await route.continue().catch(() => {});
      });
      const words: string[] = [];
      for (const url of ['/dashboard?range=30', '/boards', '/contacts']) {
        await p.goto(`${app()}${url}`, { waitUntil: 'domcontentloaded' });
        await p.waitForTimeout(1800);
        const hit = await visibleWord(p);
        if (hit) words.push(`${url}: "${hit[0]}"`);
        const skeletons = await p.locator('[data-slot="skeleton"], .animate-pulse, [aria-busy="true"]').count();
        await p.screenshot({ path: path.join(OUT, `${String((shot += 1)).padStart(3, '0')}-owner-shimmer-${url.replace(/\W+/g, '-')}.png`) });
        shots.push(`| ${shot} | ${String(shot).padStart(3, '0')}-owner-shimmer-${url.replace(/\W+/g, '-')}.png | ${url} | Owner, light: ${url} while its data is held back 3.5 s (${skeletons} shimmer blocks) |`);
        note(`${url} while loading: ${skeletons} shimmer blocks; loading words: ${hit ? hit[0] : 'none'}`);
        if (url.startsWith('/dashboard')) {
          const busy = await p.locator('section[aria-busy="true"]', { hasText: 'Leads by source' }).count();
          expectSoft(busy === 1, 'LOW', 'The Leads by source tile shows no shimmer while loading');
        }
      }
      hold = false;
      if (expectSoft(words.length === 0, 'LOW', `Loading words shown while data loads: ${words.join('; ')}`)) check('While data is held back, Dashboard (the Leads by source tile has its own shimmer), Boards and Contacts show shimmer placeholders and no loading or waking words');
    });
    await p.context().close();
  }, T);

  /** Headings vs the first row: left edges for Source, right text edges for the numbers. */
  async function alignment(p: Page) {
    return p.evaluate(() => {
      const tile = document.querySelector('[data-testid="leads-by-source"]')!;
      const heads = Array.from(tile.querySelectorAll<HTMLElement>('[role="columnheader"]'));
      const textBox = (el: Element) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
        if (!rects.length) return null;
        return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) };
      };
      const out: { col: string; heading: string; dx: number | null; wraps: boolean }[] = [];
      const rows = Array.from(tile.querySelectorAll('[data-testid^="leads-by-source-"]'));
      for (const row of rows.slice(0, 3)) {
        const cells = Array.from(row.querySelectorAll<HTMLElement>('[role="cell"]'));
        heads.forEach((h, i) => {
          if (i === 1) return; // the bar (screen-reader heading)
          if (getComputedStyle(h).display === 'none') return;
          const hb = textBox(h);
          const cb = cells[i] ? textBox(cells[i]) : null;
          if (!hb || !cb) return;
          const dx = i === 0 ? Math.round(hb.left - cb.left) : Math.round(hb.right - cb.right);
          const lh = parseFloat(getComputedStyle(h).lineHeight) || 16;
          out.push({ col: String(i), heading: (h.textContent ?? '').trim(), dx, wraps: h.getBoundingClientRect().height > lh * 1.6 });
        });
      }
      const worst = Math.max(0, ...out.map((o) => Math.abs(o.dx ?? 0)));
      return { worst, out: out.slice(0, 5) };
    });
  }

  async function swapSpanish(p: Page) {
    await p.evaluate(({ sources, tile }) => {
      const root = document.querySelector<HTMLElement>('[data-testid="leads-by-source"]')!;
      const heads = Array.from(root.querySelectorAll<HTMLElement>('[role="columnheader"]'));
      [tile.source, tile.share, tile.leads, tile.clients, tile.value].forEach((txt, i) => {
        if (!heads[i]) return;
        const sr = heads[i].querySelector<HTMLElement>(':scope > .sr-only');
        (sr ?? heads[i]).textContent = txt;
      });
      const h2 = root.querySelector('h2');
      if (h2) h2.textContent = tile.title;
      for (const a of Array.from(root.querySelectorAll<HTMLElement>('[data-testid^="lead-source-tile-link-"]'))) {
        a.textContent = sources[a.dataset.testid!.replace('lead-source-tile-link-', '')];
      }
      const noteEl = root.querySelector('[data-testid="lead-source-tile-note"]');
      if (noteEl) noteEl.textContent = tile.noteBoard;
    }, { sources: ES.sources, tile: ES.tile });
  }

  /** Words cut off or split inside a word, in the tile. */
  async function fit(p: Page) {
    return p.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[data-testid="leads-by-source"]')!;
      const over: string[] = [];
      const split: string[] = [];
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('[role="cell"], [role="columnheader"], [data-testid^="lead-source-tile-link-"]'))) {
        if (getComputedStyle(el).position === 'absolute' || !el.getBoundingClientRect().width || el.querySelector(':scope > .sr-only')) continue;
        if (el.scrollWidth > el.clientWidth + 1) over.push(`"${el.textContent}" ${el.scrollWidth}>${el.clientWidth}`);
        // A word split across lines: some line starts with no space before it.
        const t = el.firstChild;
        if (t && t.nodeType === 3 && (t.textContent ?? '').length > 1) {
          const s = t.textContent!;
          const range = document.createRange();
          let prevTop: number | null = null;
          for (let i = 0; i < s.length; i++) {
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const top = range.getBoundingClientRect().top;
            if (prevTop !== null && top > prevTop + 2 && s[i - 1] !== ' ' && s[i] !== ' ' && s[i - 1] !== '-') {
              split.push(`"${s}" splits at "${s.slice(0, i)}|${s.slice(i)}"`);
              break;
            }
            prevTop = top;
          }
        }
      }
      return { over, split, wide: root.scrollWidth - root.clientWidth, doc: document.documentElement.scrollWidth - innerWidth };
    });
  }

  it('headings line up with their columns, English and Spanish, laptop and phone; Spanish fits', async () => {
    for (const phone of [false, true]) {
      const p = await newPage(people.viewer, { phone, scheme: phone ? 'light' : 'dark' });
      await step(`tile layout ${phone ? 'phone' : 'laptop'}`, p, async () => {
        await p.goto(`${app()}/dashboard?range=90`);
        await p.getByTestId('leads-by-source-other').waitFor({ timeout: 20_000 });
        await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
        const enA = await alignment(p);
        const enFit = await fit(p);
        const small = phone ? await smallTargets(p, '[data-testid="leads-by-source"]') : [];
        await snap(p, 'viewer', `tile-en-${phone ? 'phone' : 'laptop'}`, `${phone ? 'Phone' : 'Laptop'}: Leads by source in English (headings off by at most ${enA.worst}px)`);
        await swapSpanish(p);
        await p.waitForTimeout(200);
        const esA = await alignment(p);
        const esFit = await fit(p);
        await snap(p, 'viewer', `tile-es-${phone ? 'phone' : 'laptop'}`, `${phone ? 'Phone' : 'Laptop'}: the tile with the Spanish words swapped in`);
        note(`Tile ${phone ? 'phone' : 'laptop'}: English alignment ${JSON.stringify(enA)}, fit ${JSON.stringify(enFit)}; Spanish alignment ${JSON.stringify(esA)}, fit ${JSON.stringify(esFit)}; under 44px ${small.join('; ') || 'none'}`);
        const where = phone ? 'phone' : 'laptop';
        const ok =
          expectSoft(enA.worst <= 4 && esA.worst <= 4, 'MEDIUM', `Tile headings off their columns on ${where}: English ${enA.worst}px, Spanish ${esA.worst}px (${JSON.stringify(esA.out)})`) &&
          expectSoft(!enFit.over.length && !esFit.over.length && !esFit.split.length && !enFit.split.length, 'MEDIUM', `Tile words cut or split on ${where}: ${[...enFit.over, ...enFit.split, ...esFit.over, ...esFit.split].join('; ')}`) &&
          expectSoft(esFit.doc <= 1 && esFit.wide <= 1, 'MEDIUM', `Spanish tile scrolls sideways on ${where}`) &&
          expectSoft(small.length === 0, 'LOW', `Tile rows under 44px on a phone: ${small.join('; ')}`);
        if (ok) check(`Tile on ${where}: headings sit over their columns in English (≤${enA.worst}px) and Spanish (≤${esA.worst}px); no word cut off or split mid-word; nothing scrolls sideways${phone ? '; rows are at least 44px' : ''}`);
      });
      await p.context().close();
    }
  }, T);
});

// ---------------------------------------------------------------- phone, Spanish, standing rules

describe('phone and Spanish', () => {
  it('owner on a phone (light): board, Contacts and the editor fit; tap targets; Spanish swapped into chips, filter and editor', async () => {
    const p = await newPage(people.owner, { phone: true, scheme: 'light' });
    await step('phone pages', p, async () => {
      const report: string[] = [];
      for (const url of ['/boards?source=website', '/contacts', `/boards?board=${ptBoard}`]) {
        await p.goto(`${app()}${url}`);
        await p.getByTestId('lead-source-filter').first().waitFor({ timeout: 20_000 });
        await settle(p);
        const side = await sidewaysOverflow(p);
        const small = await smallTargets(p, '[data-testid="lead-source-filter"]');
        report.push(`${url}: sideways ${side.document}px, filter under 44px: ${small.join(',') || 'none'}`);
        expectSoft(side.document <= 1, 'MEDIUM', `${url} scrolls sideways on a phone (${side.document}px)`);
        expectSoft(small.length === 0, 'LOW', `${url}: the lead source filter is under 44px on a phone: ${small.join(', ')}`);
      }
      await snap(p, 'owner', 'phone-custom-board', 'Phone, light: Personal training board with chips and the filter');
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).getByText(ISHA.name).waitFor({ timeout: 20_000 });
      await snap(p, 'owner', 'phone-contacts', 'Phone, light: Contacts with chips');
      await openContact(p, ISHA.name);
      const change = sheet(p).getByRole('button', { name: 'Change lead source' });
      const cb = await change.boundingBox();
      await change.click();
      await p.getByTestId('lead-source-editor').getByRole('combobox', { name: 'Source' }).click();
      await p.getByRole('option', { name: 'Referral', exact: true }).click();
      await p.getByTestId('lead-source-editor').getByPlaceholder('Search contacts').fill('Kabir');
      await p.getByTestId('lead-source-editor').getByRole('option', { name: /Kabir Rao/ }).waitFor({ timeout: 10_000 });
      const small = await smallTargets(p, '[data-testid="lead-source-editor"]');
      const box = await p.evaluate(() => {
        const f = document.querySelector('[data-testid="lead-source-editor"]')!;
        const r = (f.closest('[data-slot="popover-content"]') ?? f).getBoundingClientRect();
        return { left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
      });
      await snap(p, 'owner', 'phone-editor', 'Phone, light: the lead source editor on Isha\'s contact, Referral with a search hit');
      // Spanish strings swapped into the editor.
      const esEd = await p.evaluate((ed) => {
        const root = document.querySelector<HTMLElement>('[data-testid="lead-source-editor"]')!;
        const labels = Array.from(root.querySelectorAll<HTMLElement>('label'));
        if (labels[0]) labels[0].textContent = ed.source;
        if (labels[1]) labels[1].textContent = ed.referredBy;
        if (labels[2]) labels[2].textContent = ed.note;
        const ps = Array.from(root.querySelectorAll<HTMLElement>('p'));
        ps[ps.length - 1].textContent = ed.help;
        const btns = Array.from(root.querySelectorAll<HTMLElement>('button[type="button"], button[type="submit"]')).slice(-2);
        if (btns[0]) btns[0].lastChild!.textContent = ed.cancel;
        if (btns[1]) btns[1].lastChild!.textContent = ed.save;
        const over: string[] = [];
        for (const el of Array.from(root.querySelectorAll<HTMLElement>('label, p, button'))) if (el.scrollWidth > el.clientWidth + 1) over.push(`"${(el.textContent ?? '').slice(0, 30)}" ${el.scrollWidth}>${el.clientWidth}`);
        return over;
      }, ES.editor);
      await snap(p, 'owner', 'phone-editor-es', 'Phone: the editor with Spanish labels, help and buttons swapped in');
      await p.getByTestId('lead-source-editor').getByRole('button').filter({ hasText: /Cancel|Cancelar/ }).click();
      note(`Phone: ${report.join(' | ')}; Change button ${cb ? `${Math.round(cb.width)}x${Math.round(cb.height)}` : '?'}; editor box ${JSON.stringify(box)}, under 44px ${small.join('; ') || 'none'}; Spanish editor overflow ${esEd.join('; ') || 'none'}`);
      const ok =
        expectSoft(!!cb && Math.round(cb.width) >= 44 && Math.round(cb.height) >= 44, 'LOW', `The Change lead source button on a phone is ${cb?.width}x${cb?.height}`) &&
        expectSoft(box.left >= 0 && box.right <= box.vw, 'MEDIUM', `The editor goes off the phone screen: ${JSON.stringify(box)}`) &&
        expectSoft(small.length === 0, 'LOW', `Editor controls under 44px on a phone: ${small.join('; ')}`) &&
        expectSoft(esEd.length === 0, 'LOW', `Spanish words cut off in the editor: ${esEd.join('; ')}`);
      if (ok) check(`Phone (light): Boards, Contacts and the custom board don't scroll sideways and the filter is ≥44px; the Change button is ${Math.round(cb!.width)}x${Math.round(cb!.height)}; the editor (Referral with a hit) fits ${box.left}–${box.right}px of ${box.vw} with every control ≥44px; Spanish editor words fit`);

      // Spanish chips and filter on the phone board.
      await p.goto(`${app()}/boards`);
      await oppBoard(p).locator('[data-card-id]').first().waitFor({ timeout: 20_000 });
      const esBoard = await p.evaluate(({ sources, button }) => {
        for (const chip of Array.from(document.querySelectorAll<HTMLElement>('[data-lead-source]'))) chip.textContent = sources[chip.dataset.leadSource!] ?? chip.textContent;
        const f = document.querySelector('[data-testid="lead-source-filter"] [data-slot="select-value"]') ?? document.querySelector('[data-testid="lead-source-filter"] span');
        if (f) f.textContent = button;
        const over: string[] = [];
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-lead-source], [data-testid="lead-source-filter"]'))) {
          if (!el.getBoundingClientRect().width) continue;
          if (el.scrollWidth > el.clientWidth + 1) over.push(`"${el.textContent}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        return { over, doc: document.documentElement.scrollWidth - innerWidth };
      }, { sources: ES.sources, button: ES.filter.button.replace('{source}', ES.filter.all) });
      await snap(p, 'owner', 'phone-board-es', 'Phone: Spanish chip names and "Origen: Todos" swapped into the board');
      if (expectSoft(esBoard.over.length === 0 && esBoard.doc <= 1, 'LOW', `Spanish chips/filter cut off on the phone board: ${JSON.stringify(esBoard)}`)) {
        check('Phone: Spanish chip names ("Anuncio de Meta", "Recomendación"…) and "Origen: Todos" fit on the board, nothing scrolls sideways');
      }
    });
    await p.context().close();
  }, T);

  it('agent on a phone (dark): Dashboard, Boards and Contacts don\'t scroll sideways; Settings has no website form', async () => {
    const p = await newPage(people.agent, { phone: true });
    await step('agent phone', p, async () => {
      const out: string[] = [];
      for (const [url, ready] of [['/dashboard?range=90', 'leads-by-source'], ['/boards', 'opportunity-board'], ['/contacts', 'lead-source-filter']] as const) {
        await p.goto(`${app()}${url}`);
        await p.getByTestId(ready).first().waitFor({ timeout: 20_000 });
        await settle(p);
        const side = await sidewaysOverflow(p);
        out.push(`${url} ${side.document}px`);
        expectSoft(side.document <= 1, 'MEDIUM', `Agent phone: ${url} scrolls sideways (${side.document}px)`);
      }
      await p.goto(`${app()}/dashboard?range=90`);
      await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
      await snap(p, 'agent', 'phone-dashboard', 'Agent, phone, dark: Leads by source with only the agent\'s cards');
      await p.goto(`${app()}/settings?tab=deals`);
      await settle(p);
      const card = await p.getByTestId('website-form-card').count();
      expectSoft(card === 0, 'HIGH', 'Agent sees the website form on a phone');
      check(`Agent on a phone: no sideways scrolling (${out.join(', ')}); no website form in Settings`);
    });
    await p.context().close();
  }, T);
});

describe('the whole run', () => {
  it('lists findings and page errors', () => {
    note(`Findings: ${findings.length}; uncaught page errors: ${pageErrors.length}`);
    if (pageErrors.length) finding('LOW', `Uncaught page errors during the run: ${pageErrors.slice(0, 5).join(' | ')}`);
    writeReport();
    // Round 3: every round-2 finding was fixed, so any finding now fails the run.
    expect(findings).toEqual([]);
  }, T);
});
