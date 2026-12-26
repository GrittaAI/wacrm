// Lead source (part 5), round 5: the TESTER's own run, apart from the
// coder's files and the earlier testers' files. Every check is soft: a
// failure is written down as a finding (with a screenshot) and the run
// goes on, so one run gives the whole picture.
//
// Focus: the round-5 fixes as people meet them. Two people with
// Settings open at once (one saves a site while the other presses Add
// it, Saves a stale page, Dismisses, or Adds to a list filled
// meanwhile); refusals that arrive in a quick burst showing in Settings
// within seconds with no further refusal; several website leads at once
// past five in an hour (one summary per owner/admin, the right count,
// unread again after a later lead, the menu badge right after a
// reload); one visitor written in different address spellings counting
// once for the per-visitor limit. Then the round-4 checks again as a
// regression pass (refused-site notice, second site at once, list full,
// phone 44px, hand cursor, roles, known person in Activity, 429 visitor
// words, source chips, shimmer).
//
// One account (rupees) with an owner, an admin, an agent and a viewer.
// Screenshots and report.md go to e2e-screenshots/lead-source-r5-qa/.
// Script posts come from public-looking addresses (198.19.x.x), one per
// post unless a test needs the same visitor.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/lead-source-r5-qa.browser.test.ts
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { buildFormSnippet, formEndpoint, type SnippetLabels } from '@/lib/lead-source/website-form';
import en from '../../messages/en.json';
import es from '../../messages/es.json';
import { createCoach, pgClient, type Coach } from '../session';
import { sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-source-r5-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const PNID = `e2e-pnid-lsr5-${randomUUID().slice(0, 8)}`;
const T = 240_000;
const LOADING_WORDS = /\b(loading|waking|please wait|cargando|carregando)\b/i;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
type Who = Role | 'visitor';
const NAMES: Record<Role, string> = {
  owner: 'R5 Mira Owner',
  admin: 'R5 Dhruv Admin',
  agent: 'R5 Anya Agent',
  viewer: 'R5 Veer Viewer',
};
const SRC = en.LeadSource.sources as Record<string, string>;
const SET = en.LeadSource.settings;
const SNIP = en.LeadSource.snippet;
const ES_SNIP = (es.LeadSource as unknown as { snippet: SnippetLabels }).snippet;
const NOTE_PREFIX = en.LeadSource.form.notePrefix;

const KAVYA = { name: 'R5 Kavya Known', phone: '+919844500001', wa: '919844500001' };
const MEERA = { name: 'R5 Meera Ad', phone: '+919844500002' };
const LEENA = { name: 'R5 Leena Leadform', phone: '+919844500003' };
const ROHAN = { name: 'R5 Rohan Referral', phone: '+919844500004' };
const MANAV = { name: 'R5 Manav Hand', phone: '+919844500005' };
const ISHAAN = { name: 'R5 Ishaan Imported', phone: '+919844500006' };
const OJAS = { name: 'R5 Ojas Other', phone: '+919844500007' };
const WEB = { name: 'R5 Wren Website', phone: '+919844500008' };

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let site: Server;
let port = 0;
let bare = '';
let www = '';
let other = '';
let third = '';
const WIX = 'https://coachmira-r5-site-0042-usrfiles.filesusr.com';
let keyA = '';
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
      '# Lead source (part 5) round 5: tester browser run',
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
  findings.push(`${level}: ${t}${pic ? ` [${pic}]` : ''}`);
  checks.push(`FAIL (${level}): ${t}${pic ? ` [${pic}]` : ''}`);
  writeReport();
}
/** A soft assertion: true when it holds; otherwise a finding. */
function soft(ok: boolean, level: 'HIGH' | 'MEDIUM' | 'LOW', failText: string, pic?: string): boolean {
  if (!ok) finding(level, failText, pic);
  return ok;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const short = (s: string) => s.replace(`:${port}`, ':PORT');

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
  const where = short(p.url().replace(app(), ''));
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
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who?.name ?? 'visitor'} ${short(p.url())}: ${e.message}`)));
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
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));
const oppColumn = (p: Page, id: string) => oppBoard(p).locator(`section[data-column-id="${id}"]`);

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
  return contactsTable(p).locator('tr', { hasText: name }).first().locator('[data-lead-source]').first().innerText({ timeout: 3000 }).catch(() => '');
}

async function openOppCard(p: Page, dealId: string) {
  const card = oppBoard(p).locator(`[data-card-id="${dealId}"]`);
  await card.waitFor({ timeout: 20_000 });
  await card.locator('[aria-label^="Open "]').first().click();
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
}

async function openActivity(p: Page, dealId: string): Promise<string[]> {
  await openOppCard(p, dealId);
  await p.getByTestId('enquiry-tab-activity').click();
  await activityLines(p).first().waitFor({ timeout: 15_000 });
  await p.waitForTimeout(400);
  return lineTexts(p);
}

async function closeSheet(p: Page) {
  await p.keyboard.press('Escape');
  await p.getByTestId('enquiry-detail').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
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

/** The refused-site notice's layout on a phone: buttons under the words, their heights, break points, overflow. */
async function noticeLayout(p: Page) {
  return p.evaluate(() => {
    const n = document.querySelector<HTMLElement>('[data-testid="website-form-refused"]');
    const add = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-add"]');
    const dis = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-dismiss"]');
    const siteEl = n?.querySelector<HTMLElement>('[data-testid="website-form-refused-site"]');
    if (!n || !add || !dis || !siteEl) return null;
    // The words: the nearest block holding the site address.
    let words: HTMLElement = siteEl;
    while (words.parentElement && words.parentElement !== n && !words.parentElement.contains(add)) words = words.parentElement;
    const w = words.getBoundingClientRect();
    const b1 = add.getBoundingClientRect();
    const b2 = dis.getBoundingClientRect();
    const parts = Array.from(siteEl.querySelectorAll(':scope > span')).map((el) => Array.from(el.getClientRects()).filter((r) => r.width > 0.5).length);
    const lh = parseFloat(getComputedStyle(words).lineHeight) || 20;
    return {
      below: b1.top >= w.bottom - 1 && b2.top >= w.bottom - 1,
      heights: [Math.round(b1.height), Math.round(b2.height)],
      widths: [Math.round(b1.width), Math.round(b2.width)],
      wordsWidth: Math.round(w.width),
      noticeWidth: Math.round(n.getBoundingClientRect().width),
      lines: Math.round(w.height / lh),
      partsOnOneLine: parts.every((x) => x === 1),
      over: n.scrollWidth - n.clientWidth,
    };
  });
}

// ---------------------------------------------------------------- data helpers

async function contactByPhone(digits: string) {
  const r = await sql.query(
    `SELECT id, name, email, lead_source FROM contacts WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') = $2`,
    [acct(), digits],
  );
  return r.rows[0] as { id: string; name: string; email: string | null; lead_source: string } | undefined;
}
const contactsWithPhone = async (digits: string) =>
  Number((await sql.query(`SELECT count(*) n FROM contacts WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') = $2`, [acct(), digits])).rows[0].n);

async function dealsOf(contactId: string) {
  const r = await sql.query(
    `SELECT d.id, d.status, d.lead_source FROM deals d JOIN pipelines p ON p.id = d.pipeline_id WHERE d.contact_id = $1 AND p.is_enquiries ORDER BY d.created_at`,
    [contactId],
  );
  return r.rows as { id: string; status: string; lead_source: string }[];
}
const notesOf = (contactId: string) =>
  sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1 ORDER BY created_at`, [contactId]).then((r) => r.rows.map((x) => x.note_text as string));
const formRow = () =>
  sql
    .query(`SELECT allowed_origins, refused_origin, refused_count FROM website_forms WHERE account_id = $1`, [acct()])
    .then((r) => r.rows[0] as { allowed_origins: string[]; refused_origin: string | null; refused_count: number } | undefined);
const noticesFor = (contactId: string) =>
  sql.query(`SELECT user_id FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [contactId]).then((r) => r.rows.map((x) => x.user_id as string).sort());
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

let visitorN = 0;
const freshIp = () => {
  visitorN += 1;
  return `198.19.${10 + Math.floor(visitorN / 250)}.${(visitorN % 250) + 1}`;
};
/** A form post from Node, as a browser on `origin` would send it. */
async function postForm(origin: string | null, fields: Record<string, string>, ip = freshIp()) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip };
  if (origin) headers.origin = origin;
  return fetch(new URL(`/api/forms/${keyA}`, app()), { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}
/** A form post with the address headers given exactly (x-forwarded-for, cloudfront-viewer-address). */
async function postFormHeaders(origin: string, fields: Record<string, string>, addr: Record<string, string>) {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', origin, ...addr };
  return fetch(new URL(`/api/forms/${keyA}`, app()), { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}

/** The menu's unread-notifications badge text ('' when there is none). */
const badgeText = (p: Page) =>
  p
    .locator('aside[aria-label="Primary"] [aria-label$="unread notifications"], aside[aria-label="Primary"] [aria-label$="unread notification"]')
    .first()
    .innerText({ timeout: 3000 })
    .then((t) => t.trim(), () => '');
const unreadInDb = (userId: string) =>
  sql.query(`SELECT count(*) n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]).then((r) => Number(r.rows[0].n));

/** Waits for an earlier toast with this text to go, does `act`, then whether the toast shows. */
async function actToast(p: Page, text: string, act: () => Promise<void>): Promise<boolean> {
  await p.getByText(text).first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
  await act();
  return toastShown(p, text);
}
const boxSites = async (p: Page) =>
  (await p.getByTestId('website-form-origins').inputValue().catch(() => ''))
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
const sorted = (a: readonly string[] | undefined) => [...(a ?? [])].sort();

/** A signed WhatsApp Cloud API text message, with an ad referral when `ad` is given. */
async function waMessage(from: string, name: string, text: string, ad?: { id: string; headline: string }) {
  const message: Record<string, unknown> = { from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } };
  if (ad) message.referral = { source_url: `https://fb.me/${ad.id}`, source_id: ad.id, source_type: 'ad', headline: ad.headline, body: 'Message us', media_type: 'image', ctwa_clid: `clid-${ad.id}` };
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba-r5', changes: [{ field: 'messages', value: {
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

/** Fills and sends the pasted form on a visitor's page; returns what the form says after. */
async function sendSnippet(v: Page, f: { name?: string; phone: string; email?: string; message?: string }, labels: SnippetLabels = SNIP) {
  if (f.name !== undefined) await v.getByPlaceholder(labels.name).fill(f.name);
  await v.getByPlaceholder(labels.phone).fill(f.phone);
  await v.getByPlaceholder(labels.email).fill(f.email ?? '');
  await v.getByPlaceholder(labels.message).fill(f.message ?? '');
  await v.evaluate(() => {
    const st = document.querySelector('.pushup-form-status');
    if (st) st.textContent = '';
  });
  await v.getByRole('button', { name: labels.send }).click();
  return poll(async () => ((await v.locator('.pushup-form-status').textContent()) ?? '').trim(), (t) => t !== '' && t !== labels.sending, 15_000);
}

function sitePage(body: string, lang = 'en') {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coach Mira</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:32px auto;padding:0 16px;color:#111;background:#fff}
.pushup-form{display:grid;gap:10px}.pushup-form input,.pushup-form textarea{padding:10px;border:1px solid #bbb;border-radius:8px;font:inherit}
.pushup-form button{padding:12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer}
.pushup-form-status{font-weight:600}</style></head>
<body><h1>Coaching with Mira</h1>${body}</body></html>`;
}

async function settingsPage(p: Page) {
  await p.goto(`${app()}/settings?tab=deals`);
  await p.getByTestId('website-form-card').waitFor({ timeout: 20_000 });
  await p.getByTestId('website-form-snippet').waitFor({ timeout: 20_000 });
  await p.waitForTimeout(400);
}
const noticeText = async (p: Page) => ((await p.getByTestId('website-form-refused').innerText({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const toastShown = (p: Page, text: string) => p.getByText(text).first().waitFor({ timeout: 8000 }).then(() => true, () => false);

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
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at) VALUES ($1, $2, $3, $4, 'connected', now())`,
    [owner, acct(), PNID, encrypt('e2e-token-meta-will-refuse')],
  );
  const pipe = (await sql.query(`SELECT id FROM pipelines WHERE account_id = $1 AND is_enquiries`, [acct()])).rows[0].id as string;
  for (const row of (await sql.query(`SELECT id, stage_key FROM pipeline_stages WHERE pipeline_id = $1`, [pipe])).rows) ids[`stage_${row.stage_key}`] = row.id;

  const contact = async (phone: string, name: string, source: string, detail: Record<string, unknown> = {}, daysAgo = 0) =>
    (
      await sql.query(
        `INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb, now() - make_interval(days => $7::int)) RETURNING id`,
        [owner, acct(), phone, name, source, JSON.stringify(detail), daysAgo],
      )
    ).rows[0].id as string;
  const chat = async (contactId: string, agent: string | null) =>
    (await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`, [owner, acct(), contactId, agent])).rows[0].id as string;
  const enquiry = async (contactId: string, chatId: string | null, source: string, detail: Record<string, unknown>, daysAgo: number) => {
    const id = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3,$4,$5::jsonb) AS id`, [acct(), contactId, chatId, source, JSON.stringify(detail)])).rows[0].id as string;
    await sql.query(`UPDATE deals SET created_at = now() - make_interval(days => $2::int) WHERE id = $1`, [id, daysAgo]);
    return id;
  };
  const ad = { ad_id: '1204440001', ad_name: 'R5 New year shred', ad_type: 'ad', ad_url: 'https://fb.me/r5ny' };
  ids.kavya = await contact(KAVYA.phone, KAVYA.name, 'whatsapp', {}, 2);
  ids.kavyaDeal = await enquiry(ids.kavya, await chat(ids.kavya, people.agent.id), 'whatsapp', {}, 2);
  ids.meera = await contact(MEERA.phone, MEERA.name, 'meta_ad', ad, 1);
  ids.meeraDeal = await enquiry(ids.meera, await chat(ids.meera, null), 'meta_ad', ad, 1);
  ids.leena = await contact(LEENA.phone, LEENA.name, 'meta_lead_form', { form_name: 'R5 Spring form' }, 3);
  ids.leenaDeal = await enquiry(ids.leena, null, 'meta_lead_form', { form_name: 'R5 Spring form' }, 3);
  ids.rohan = await contact(ROHAN.phone, ROHAN.name, 'referral', { referred_by_contact_id: ids.kavya }, 4);
  ids.rohanDeal = await enquiry(ids.rohan, null, 'referral', { referred_by_contact_id: ids.kavya }, 4);
  ids.manav = await contact(MANAV.phone, MANAV.name, 'manual', {}, 5);
  ids.manavDeal = await enquiry(ids.manav, null, 'manual', {}, 5);
  ids.ishaan = await contact(ISHAAN.phone, ISHAAN.name, 'import', {}, 6);
  ids.ishaanDeal = await enquiry(ids.ishaan, null, 'import', {}, 6);
  ids.ojas = await contact(OJAS.phone, OJAS.name, 'other', { note: 'Flyer at the gym' }, 7);
  ids.ojasDeal = await enquiry(ids.ojas, null, 'other', { note: 'Flyer at the gym' }, 7);
  ids.web = await contact(WEB.phone, WEB.name, 'website', { page_url: 'https://coach-mira.example/' }, 2);
  ids.webDeal = await enquiry(ids.web, null, 'website', { page_url: 'https://coach-mira.example/' }, 2);

  site = createServer((req, res) => {
    const u = req.url ?? '/';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (u.startsWith('/es')) return res.end(sitePage(buildFormSnippet({ endpoint: formEndpoint(app(), keyA), labels: ES_SNIP }), 'es'));
    return res.end(sitePage(buildFormSnippet({ endpoint: formEndpoint(app(), keyA) })));
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  port = (site.address() as AddressInfo).port;
  bare = `http://coach-r5.test:${port}`;
  www = `http://www.coach-r5.test:${port}`;
  other = `http://other-r5.test:${port}`;
  third = `http://third-r5.test:${port}`;
  browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP coach-r5.test 127.0.0.1, MAP www.coach-r5.test 127.0.0.1, MAP other-r5.test 127.0.0.1, MAP third-r5.test 127.0.0.1'],
  });
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => site?.close(r));
  await sql.end();
});

// ---------------------------------------------------------------- 1. refused sites

describe('refused sites in Settings', () => {
  it('a burst of refusals from the unlisted site: every post counted; owner sees the notice; admin on a phone; agent and viewer see nothing', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('refused count', p, async () => {
      await settingsPage(p);
      const text = await poll(async () => (await p.getByTestId('website-form-snippet').textContent()) ?? '', (t) => /wf_[0-9a-f]{32}/.test(t));
      keyA = text.match(/wf_[0-9a-f]{32}/)![0];
      const off = await p.getByTestId('website-form-off').innerText().catch(() => '');
      await p.getByTestId('website-form-builder-help').scrollIntoViewIfNeeded().catch(() => {});
      const pic0 = await snap(p, 'owner', 'settings-form-off', 'Settings › Website form before any site is listed: the form-off notice and the site-builder help line');
      if (soft(off.includes('The form is off'), 'MEDIUM', `No form-off notice with an empty list ("${off}")`, pic0)) check('With no site listed Settings says the form is off and shows the site-builder help line', pic0);

      // 1 post in Chromium, then 2 by script at once; 5.5 s later 5 at once (8);
      // then nothing: Settings must catch up by itself within ~10-15 s
      // (round 5: held refusals written by a 10 s timer). Then a quick
      // burst of 4 more at once (12), and again no further refusal.
      const v = await newPage(null, { scheme: 'light' });
      await v.goto(`${bare}/`);
      const firstAnswer = v.waitForResponse((r) => r.url().includes('/api/forms/') && r.request().method() === 'POST', { timeout: 15_000 });
      const said = await sendSnippet(v, { name: 'R5 Too Early', phone: '98445 00090', message: 'Hello?' });
      const first = await firstAnswer.then(async (r) => `${r.status()} ${(await r.text().catch(() => '')).slice(0, 100)}`, () => 'no answer seen');
      note(`The visitor's first post (seconds after Settings made the form): HTTP ${first}`);
      // Counted only when it was refused for its site (403); otherwise the expected counts are one lower.
      const w8 = first.startsWith('403') ? 8 : 7;
      const w12 = w8 + 4;
      const picV = await snap(v, 'visitor', 'site-not-listed', `The coach's site before it is listed: the form says "${said}" (HTTP ${first.slice(0, 3)})`);
      soft(first.startsWith('403'), 'LOW', `The visitor's first post, seconds after Settings made the form, was answered HTTP ${first} rather than refused for its site (403), so it isn't counted in Settings`, picV);
      await v.context().close();
      const statuses: number[] = [];
      statuses.push(...(await Promise.all([0, 1].map((i) => postForm(bare, { name: `R5 Early ${i}`, phone: `98445009${10 + i}` })))).map((r) => r.status));
      await sleep(5500);
      statuses.push(...(await Promise.all([0, 1, 2, 3, 4].map((i) => postForm(bare, { name: `R5 Early b${i}`, phone: `98445009${20 + i}` })))).map((r) => r.status));
      /** Reloads Settings until the notice reads `want` posts, up to `ms`; seconds it took (from now) or -1, and the last count seen. */
      const catchUp = async (want: number, ms: number) => {
        const t0 = Date.now();
        let seen = -1;
        const trail: string[] = [];
        while (Date.now() - t0 < ms) {
          await p.reload();
          await p.getByTestId('website-form-refused').waitFor({ timeout: 6000 }).catch(() => {});
          const m = (await noticeText(p)).match(/\((\d+) posts?\)/);
          seen = Number(m?.[1] ?? -1);
          trail.push(`${Math.round((Date.now() - t0) / 1000)}s:${seen}`);
          if (seen >= want) return { secs: Math.round((Date.now() - t0) / 100) / 10, seen, trail: trail.join(' ') };
          await sleep(1500);
        }
        return { secs: -1, seen, trail: trail.join(' ') };
      };
      const dbAt0 = (await formRow())?.refused_count;
      const c8 = await catchUp(w8, 25_000);
      const pic8 = await snap(p, 'owner', 'settings-refused-caught-up-8', `${w8} counted refusals in two bursts, then none: Settings read "(${c8.seen} posts)" ${c8.secs >= 0 ? `${c8.secs} s after the last post` : 'not within 25 s'} (database had ${dbAt0} right after the burst)`);
      note(`Burst catch-up 1: statuses ${JSON.stringify(statuses)}; DB right after the burst ${dbAt0}; Settings showed 8 after ${c8.secs} s (last seen ${c8.seen}); seen over time ${c8.trail}`);
      if (soft(c8.secs >= 0 && c8.secs <= 15, 'MEDIUM', `Refusals in a quick burst: Settings did not catch up to ${w8} within 15 s without another refusal (took ${c8.secs} s, last seen ${c8.seen}; DB right after the burst ${dbAt0})`, pic8)) check(`Round 5: after a quick burst (${w8} refusals) and no further refusal, Settings showed "(${w8} posts)" within ${c8.secs} s (database had ${dbAt0} right after the burst)`, pic8);
      statuses.push(...(await Promise.all([0, 1, 2, 3].map((i) => postForm(bare, { name: `R5 Early c${i}`, phone: `98445009${30 + i}` })))).map((r) => r.status));
      const dbAt1 = (await formRow())?.refused_count;
      const c12 = await catchUp(w12, 25_000);
      const pic12 = await snap(p, 'owner', 'settings-refused-caught-up-12', `4 more at once right after: Settings read "(${c12.seen} posts)" ${c12.secs >= 0 ? `${c12.secs} s after the last post` : 'not within 25 s'} (database had ${dbAt1} right after)`);
      note(`Burst catch-up 2: DB right after ${dbAt1}; Settings showed 12 after ${c12.secs} s (last seen ${c12.seen}); seen over time ${c12.trail}`);
      if (soft(c12.secs >= 0 && c12.secs <= 15, 'MEDIUM', `A second quick burst: Settings did not reach ${w12} within 15 s (took ${c12.secs} s, last seen ${c12.seen}; DB right after ${dbAt1})`, pic12)) check(`Round 5: a second quick burst of 4 shows as "(${w12} posts)" within ${c12.secs} s, with no refusal after it`, pic12);
      soft(said === SNIP.failed && statuses.every((s) => s === 403), 'HIGH', `With no site listed a post was not refused ("${said}", ${JSON.stringify(statuses)})`, picV);
      await sleep(3000);
      const settled = (await formRow())?.refused_count;
      soft(settled === w12, 'LOW', `Refused count settled at ${settled}, expected exactly ${w12} (no double counting)`, pic12);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 }).catch(() => {});
      const nText = await noticeText(p);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const ptr = await notPointer(p, '[data-testid="website-form-card"]');
      const pic1 = await snap(p, 'owner', 'settings-refused-12', `After 12 refused posts from ${short(bare)}: "${short(nText)}"`);
      const m = nText.match(/\((\d+) posts?\)/);
      if (soft(nText.includes(`Posts from ${bare} were refused`) && nText.includes('Add it') && nText.includes('Dismiss'), 'MEDIUM', `Refused notice doesn't name the site with Add it and Dismiss ("${short(nText)}")`, pic1) &&
        soft(Number(m?.[1]) === w12, 'LOW', `Refused count (L1): ${w12} posts refused in three bursts, Settings says "(${m?.[1]} posts)"`, pic1)) check(`L1: ${w12} refused posts in three bursts show as "(${m?.[1]} posts)" with Add it and Dismiss`, pic1);
      if (soft(ptr.length === 0, 'LOW', `Website form card controls without the hand cursor: ${ptr.join('; ')}`, pic1)) check('Every control on the Website form card, Add it and Dismiss included, shows the hand cursor', pic1);

      // Admin on a phone (dark).
      const a = await newPage(people.admin, { phone: true });
      await settingsPage(a);
      await a.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      await animationsDone(a);
      const lay = await noticeLayout(a);
      const small = await smallTargets(a, '[data-testid="website-form-card"]');
      const side = await sidewaysOverflow(a);
      const picA = await snap(a, 'admin', 'phone-refused-notice', `Phone, dark: the admin's refused-site notice; layout ${JSON.stringify(lay)}`);
      await a.context().close();
      note(`Phone notice (bare site): ${JSON.stringify(lay)}; card controls under 44px: ${small.join('; ') || 'none'}; sideways ${JSON.stringify(side)}`);
      if (soft(!!lay && lay.below && lay.heights.every((h) => h >= TAP_MIN) && lay.partsOnOneLine && lay.over <= 1 && lay.lines <= 4, 'LOW', `L3: phone refused-site notice cramped: ${JSON.stringify(lay)}`, picA)) check(`L3: on a phone Add it and Dismiss sit under the words (${lay?.heights.join('/')} px tall), the words use the notice's width (${lay?.wordsWidth}/${lay?.noticeWidth} px, ${lay?.lines} lines), the address doesn't break mid-part`, picA);
      if (soft(small.length === 0, 'LOW', `Phone: Website form card controls under 44px: ${small.join('; ')}`, picA)) check('Phone: every control on the Website form card (copy, sites box, country code, save, notice buttons) is at least 44px', picA);
      soft(side.document <= 1 && side.main <= 1, 'MEDIUM', `Phone Settings scrolls sideways with the notice: ${JSON.stringify(side)}`, picA);

      // Agent and viewer: no form, no notice, nothing in the page's answers.
      for (const who of ['agent', 'viewer'] as const) {
        const q = await newPage(people[who], { phone: who === 'viewer' });
        const bodies: string[] = [];
        q.on('response', async (r) => {
          if (!r.url().startsWith(app())) return;
          if (!/json|text|javascript/.test(r.headers()['content-type'] ?? '')) return;
          bodies.push(await r.text().catch(() => ''));
        });
        await q.goto(`${app()}/settings?tab=deals`);
        await settle(q);
        await q.waitForTimeout(800);
        const cards = await q.getByTestId('website-form-card').count();
        const mainText = await q.locator('main').innerText().catch(() => '');
        const leak = bodies.some((b) => b.includes(`coach-r5.test:${port}`) || b.includes(keyA));
        const picR = await snap(q, who, 'settings-no-form', `${NAMES[who]}: Settings › Deals tab, no Website form and no refused-site notice`);
        await q.context().close();
        if (soft(cards === 0 && !mainText.includes('were refused') && !mainText.includes('Website form'), 'HIGH', `${who} sees the Website form or the refused notice`, picR) &&
          soft(!leak, 'HIGH', `${who}'s Settings answers carry the form key or the refused site`, picR)) check(`${NAMES[who]} (${who}): no Website form or refused notice in Settings, and neither the key nor the site in the page's answers`, picR);
      }
    });
    await p.context().close();
  }, T);

  it('Add it: toast, notice gone, the site works within a minute; a second site refused straight after shows at once (M1); Dismiss, then a third site shows at once (M1)', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('add it and M1', p, async () => {
      await settingsPage(p);
      await p.getByTestId('website-form-refused-add').click();
      const t0 = Date.now();
      const toast = await toastShown(p, SET.refusedAdded.replace('{site}', bare));
      const saved = await poll(formRow, (r) => (r?.allowed_origins.length ?? 0) > 0);
      const gone = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000)) === 0;
      const offGone = (await p.getByTestId('website-form-off').count()) === 0;
      const pic1 = await snap(p, 'owner', 'settings-added', `Add it: toast ${toast}, notice gone ${gone}, list ${short(JSON.stringify(saved?.allowed_origins))}`);
      if (soft(toast && gone && offGone && same(saved?.allowed_origins, [bare]) && saved?.refused_origin === null, 'MEDIUM', `Add it: toast ${toast}, notice gone ${gone}, off gone ${offGone}, row ${short(JSON.stringify(saved))}`, pic1)) check(`Add it saves ${short(bare)}, says "${short(SET.refusedAdded.replace('{site}', bare))}", and clears both notices`, pic1);

      // M1: straight after Add it (no wait), a post from another site (the Wix address the help line names).
      const w1 = await postForm(WIX, { name: 'R5 Wix', phone: '9844500940' });
      const rowW = await poll(formRow, (r) => r?.refused_origin === WIX, 6000);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 }).catch(() => {});
      const wText = await noticeText(p);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const pic2 = await snap(p, 'owner', 'settings-second-site', `Seconds after Add it, a post from ${WIX} (${w1.status}): "${wText}"`);
      note(`M1 after Add it: post ${w1.status} ${Math.round((Date.now() - t0) / 1000)} s after Add it; DB ${short(JSON.stringify(rowW))}; notice "${wText}"`);
      if (soft(w1.status === 403 && wText.includes(`Posts from ${WIX} were refused (1 post)`), 'MEDIUM', `M1: a second site refused straight after Add it doesn't show: ${w1.status}, DB ${short(JSON.stringify(rowW))}, notice "${wText}"`, pic2)) check(`M1: a second site refused seconds after Add it shows at once: "${wText.split('.').slice(0, 3).join('.')}…"`, pic2);

      // The long address on a phone (L3).
      const a = await newPage(people.admin, { phone: true, scheme: 'light' });
      await settingsPage(a);
      await a.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      await animationsDone(a);
      const lay = await noticeLayout(a);
      const side = await sidewaysOverflow(a);
      const picA = await snap(a, 'admin', 'phone-long-address', `Phone, light: the notice with the long Wix address; layout ${JSON.stringify(lay)}`);
      await a.context().close();
      note(`Phone notice (long Wix address): ${JSON.stringify(lay)}; sideways ${JSON.stringify(side)}`);
      if (soft(!!lay && lay.below && lay.heights.every((h) => h >= TAP_MIN) && lay.over <= 1 && side.document <= 1, 'LOW', `L3: phone notice with a long address: ${JSON.stringify(lay)}, sideways ${JSON.stringify(side)}`, picA)) check(`L3: with a long site-builder address the phone notice still fits (${lay?.lines} lines, buttons under the words, no sideways scroll)`, picA);

      // The visitor on the listed site: works within a minute of Add it.
      const v = await newPage(null, { scheme: 'light' });
      await v.goto(`${bare}/`);
      let said = '';
      let tries = 0;
      while (Date.now() - t0 < 60_000) {
        tries += 1;
        said = await sendSnippet(v, { name: 'R5 Added Site', phone: '98445 00941', message: `Try ${tries}` });
        if (said === SNIP.thanks) break;
        await sleep(2500);
      }
      const took = Math.round((Date.now() - t0) / 1000);
      const picV = await snap(v, 'visitor', 'site-added-works', `After Add it: "${said}" after ${took} s (${tries} tries)`);
      note(`Add it → the site works after ${took} s, ${tries} tries ("${said}")`);
      if (soft(said === SNIP.thanks, 'HIGH', `The site still refused ${took} s after Add it ("${said}")`, picV)) check(`After Add it the site's form works within ${took} s (${tries} tries), as the toast promises ("within a minute")`, picV);

      // www in front of the listed bare site: works, and is never shown as refused.
      await v.goto(`${www}/plans`);
      const saidW = await sendSnippet(v, { name: 'R5 Www Visitor', phone: '98445 00942' });
      const picW = await snap(v, 'visitor', 'www-works', `The same form at ${short(www)}: "${saidW}"`);
      await v.context().close();
      const cw = await poll(() => contactByPhone('919844500942'), (c) => !!c, 6000);
      const rowAfterW = await formRow();
      if (soft(saidW === SNIP.thanks && cw?.lead_source === 'website' && rowAfterW?.refused_origin !== www, 'HIGH', `www. in front of the listed site: "${saidW}", contact ${JSON.stringify(cw)}, refused ${short(String(rowAfterW?.refused_origin))}`, picW)) check(`www and bare are one site: ${short(bare)} listed, the form at ${short(www)} works (contact saved as Website) and isn't noted as refused`, picW);

      // Dismiss (the Wix notice), then a third site straight after.
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 });
      await p.getByTestId('website-form-refused-dismiss').click();
      const dToast = await toastShown(p, SET.refusedDismissed);
      const dGone = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000)) === 0;
      await p.reload();
      await settle(p);
      const dAfter = await p.getByTestId('website-form-refused').count();
      const rowD = await formRow();
      const picD = await snap(p, 'owner', 'settings-dismissed', `Dismiss: toast ${dToast}, gone ${dGone}, after a reload ${dAfter} notices; list ${short(JSON.stringify(rowD?.allowed_origins))}`);
      if (soft(dToast && dGone && dAfter === 0 && same(rowD?.allowed_origins, [bare]), 'MEDIUM', `Dismiss: toast ${dToast}, gone ${dGone}, after reload ${dAfter}, list ${short(JSON.stringify(rowD?.allowed_origins))}`, picD)) check(`Dismiss says "${SET.refusedDismissed}", the notice stays gone after a reload and the list is kept`, picD);
      const v3 = await newPage(null, { scheme: 'light' });
      await v3.goto(`${third}/`);
      const said3 = await sendSnippet(v3, { name: 'R5 Third Site', phone: '98445 00943' });
      await v3.context().close();
      const row3 = await poll(formRow, (r) => r?.refused_origin === third, 6000);
      await p.reload();
      await p.getByTestId('website-form-refused').waitFor({ timeout: 15_000 }).catch(() => {});
      const tText = await noticeText(p);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const pic3 = await snap(p, 'owner', 'settings-third-site', `Straight after Dismiss a visitor on ${short(third)} ("${said3}"): "${short(tText)}"`);
      if (soft(said3 === SNIP.failed && tText.includes(`Posts from ${third} were refused (1 post)`), 'MEDIUM', `M1: a site refused straight after Dismiss doesn't show: "${said3}", DB ${short(JSON.stringify(row3))}, notice "${short(tText)}"`, pic3)) check('M1: right after Dismiss, a visitor on another unlisted site shows at once as "(1 post)"', pic3);

      // The same site again after its notice is dismissed (a note only).
      await p.getByTestId('website-form-refused-dismiss').click();
      await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000);
      await sleep(6000);
      const again = (await postForm(third, { name: 'R5 Third again', phone: '9844500944' })).status;
      const rowAgain = await poll(formRow, (r) => r?.refused_origin === third, 6000);
      note(`The dismissed site posts again 6 s later (${again}): DB ${short(JSON.stringify(rowAgain))} (shows again: ${rowAgain?.refused_origin === third})`);
    });
    await p.context().close();
  }, T);

  it('two people with Settings open (owner laptop, admin phone): Add it keeps the admin\'s new site; a stale Save says the list changed, shows the merged list and loses nothing; Dismiss keeps the list; 19 shown / 20 saved: Add it says full and shows the 20', async () => {
    const p = await newPage(people.owner);
    const a = await newPage(people.admin, { phone: true, scheme: 'light' });
    await step('two people', p, async () => {
      const SA = 'https://admin-site-r5.example';
      const SA2 = 'https://admin-second-r5.example';
      const SO = 'https://owner-site-r5.example';
      const SD = 'https://admin-during-dismiss-r5.example';
      const aBox = a.getByTestId('website-form-origins');
      const pBox = p.getByTestId('website-form-origins');
      // Setup: the list is [bare], no notice; then a real refused post from `other`.
      // First let any refusal held back by the earlier test be written (10 s timer).
      await sleep(11_000);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = NULL, refused_count = 0, refused_at = NULL WHERE account_id = $1`, [acct(), [bare]]);
      await sleep(5500);
      const r0 = await postForm(other, { name: 'R5 Other Site', phone: '9844500950' });
      const row0 = await poll(formRow, (r) => r?.refused_origin === other, 15_000);
      await settingsPage(p);
      await settingsPage(a);
      const pN = await noticeText(p);
      const aN = await noticeText(a);
      note(`Two people, start: post ${r0.status}; DB ${short(JSON.stringify(row0))}; owner notice "${short(pN)}"; admin notice "${short(aN)}"`);
      soft(r0.status === 403 && pN.includes(other) && aN.includes(other), 'MEDIUM', `Both pages should show the refused site ${short(other)}: post ${r0.status}, owner "${short(pN)}", admin "${short(aN)}"`);

      // 1. The admin saves a site; the owner, on the page loaded before that, presses Add it.
      await aBox.fill(`${bare}\n${SA}`);
      const aSaved = await actToast(a, SET.saved, () => a.getByTestId('website-form-save').click());
      await poll(formRow, (r) => !!r?.allowed_origins.includes(SA), 6000);
      const picA1 = await snap(a, 'admin', 'two-admin-saves-site', `Phone: the admin saves ${SA} while the owner's Settings is open (toast ${aSaved})`);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const added = await actToast(p, SET.refusedAdded.replace('{site}', other), () => p.getByTestId('website-form-refused-add').click());
      const want1 = sorted([bare, SA, other]);
      const row1 = await poll(formRow, (r) => !!r?.allowed_origins.includes(other), 6000);
      const box1 = await poll(() => boxSites(p), (b) => b.includes(SA) && b.includes(other), 6000);
      const gone1 = (await poll(() => p.getByTestId('website-form-refused').count(), (n) => n === 0, 6000)) === 0;
      await pBox.scrollIntoViewIfNeeded().catch(() => {});
      const pic1 = await snap(p, 'owner', 'two-add-it-keeps-admin-site', `Add it on a page loaded before the admin saved ${SA}: list ${short(JSON.stringify(row1?.allowed_origins))}; box ${short(JSON.stringify(box1))}`);
      note(`Two people 1 (Add it on a stale page): admin toast ${aSaved}; owner toast ${added}; DB ${short(JSON.stringify(row1))}; owner box ${short(JSON.stringify(box1))}; notice gone ${gone1}`);
      soft(aSaved, 'LOW', 'The admin\'s phone save showed no "Website form saved" toast', picA1);
      if (soft(added && same(sorted(row1?.allowed_origins), want1) && row1?.refused_origin === null && same(sorted(box1), want1) && gone1, 'HIGH', `Add it on a page loaded before the admin's save lost a site or didn't refresh: toast ${added}, DB ${short(JSON.stringify(row1?.allowed_origins))}, box ${short(JSON.stringify(box1))}, notice gone ${gone1}`, pic1)) check(`Two people: the admin saves ${SA}, the owner (page loaded before) presses Add it: both kept (${want1.length} sites in the database and in the owner's box), notice gone`, pic1);

      // 2. The admin's page is now behind (it lacks the owner's added site): they add one more and Save.
      await aBox.fill(`${bare}\n${SA}\n${SA2}`);
      const changed = await actToast(a, SET.listChanged, () => a.getByTestId('website-form-save').click());
      const row2 = await formRow();
      const box2 = await poll(() => boxSites(a), (b) => b.includes(other) && b.includes(SA2), 6000);
      await aBox.scrollIntoViewIfNeeded().catch(() => {});
      const pic2 = await snap(a, 'admin', 'two-stale-save-told', `Phone: the admin saves a page that is behind: toast "${changed ? SET.listChanged : 'none'}"; box ${short(JSON.stringify(box2))}`);
      const want2 = sorted([...want1, SA2]);
      if (soft(changed && same(sorted(row2?.allowed_origins), want1) && same(sorted(box2), want2), 'HIGH', `A stale Save: toast ${changed}, DB ${short(JSON.stringify(row2?.allowed_origins))} (should be unchanged ${short(JSON.stringify(want1))}), box ${short(JSON.stringify(box2))} (should be ${short(JSON.stringify(want2))})`, pic2)) check(`A Save on a page that is behind is refused with "${SET.listChanged}", changes nothing, and the box shows the new list with the admin's own addition (${want2.length} sites)`, pic2);
      const saved2 = await actToast(a, SET.saved, () => a.getByTestId('website-form-save').click());
      const row3 = await poll(formRow, (r) => !!r?.allowed_origins.includes(SA2), 6000);
      const pic3 = await snap(a, 'admin', 'two-stale-save-again', `Phone: the admin saves again: toast ${saved2}; list ${short(JSON.stringify(row3?.allowed_origins))}`);
      if (soft(saved2 && same(sorted(row3?.allowed_origins), want2), 'HIGH', `Saving again after "list changed" lost a site: toast ${saved2}, DB ${short(JSON.stringify(row3?.allowed_origins))}`, pic3)) check(`Saving again keeps every site: ${want2.length} sites, the owner's ${short(other)} included`, pic3);

      // 3. The owner's page is behind now (lacks SA2): they take SA off, add SO, and Save.
      await pBox.fill([bare, other, SO].join('\n'));
      const changedO = await actToast(p, SET.listChanged, () => p.getByTestId('website-form-save').click());
      const want4 = sorted([bare, other, SA2, SO]);
      const box4 = await poll(() => boxSites(p), (b) => b.includes(SA2) && b.includes(SO), 6000);
      const row4 = await formRow();
      await pBox.scrollIntoViewIfNeeded().catch(() => {});
      const pic4 = await snap(p, 'owner', 'two-stale-save-merged', `The owner took ${SA} off and added ${SO} on a page that is behind: toast "${changedO ? SET.listChanged : 'none'}"; box ${short(JSON.stringify(box4))}`);
      if (soft(changedO && same(sorted(row4?.allowed_origins), want2) && same(sorted(box4), want4), 'MEDIUM', `Stale Save with a removal: toast ${changedO}, DB ${short(JSON.stringify(row4?.allowed_origins))}, box ${short(JSON.stringify(box4))} (should be ${short(JSON.stringify(want4))}: the removal kept, the admin's ${SA2} kept)`, pic4)) check(`A stale Save that takes a site off and adds one: told the list changed; the box keeps the removal and the addition and the admin's ${SA2}`, pic4);
      const saved4 = await actToast(p, SET.saved, () => p.getByTestId('website-form-save').click());
      const row5 = await poll(formRow, (r) => !!r?.allowed_origins.includes(SO), 6000);
      const pic5 = await snap(p, 'owner', 'two-stale-save-merged-saved', `Saved again: ${short(JSON.stringify(row5?.allowed_origins))}`);
      if (soft(saved4 && same(sorted(row5?.allowed_origins), want4), 'MEDIUM', `Owner saving again: toast ${saved4}, DB ${short(JSON.stringify(row5?.allowed_origins))}`, pic5)) check(`Saving again stores exactly that list (${want4.length} sites)`, pic5);

      // 4. Dismiss on a page that is behind keeps the list (the admin saves SD meanwhile).
      await sleep(5500);
      await postForm(third, { name: 'R5 Third Dismiss', phone: '9844500952' });
      await poll(formRow, (r) => r?.refused_origin === third, 15_000);
      await settingsPage(p);
      await settingsPage(a);
      await aBox.fill([...want4, SD].join('\n'));
      const aSaved3 = await actToast(a, SET.saved, () => a.getByTestId('website-form-save').click());
      await poll(formRow, (r) => !!r?.allowed_origins.includes(SD), 6000);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const dismissed = await actToast(p, SET.refusedDismissed, () => p.getByTestId('website-form-refused-dismiss').click());
      const row6 = await poll(formRow, (r) => r?.refused_origin === null, 6000);
      const box6 = await poll(() => boxSites(p), (b) => b.includes(SD), 6000);
      const pic6 = await snap(p, 'owner', 'two-dismiss-keeps-list', `Dismiss on a page loaded before the admin saved ${SD}: list ${short(JSON.stringify(row6?.allowed_origins))}; box ${short(JSON.stringify(box6))}`);
      const want6 = sorted([...want4, SD]);
      if (soft(aSaved3 && dismissed && same(sorted(row6?.allowed_origins), want6) && row6?.refused_origin === null && same(sorted(box6), want6), 'HIGH', `Dismiss changed the site list: toast ${dismissed}, DB ${short(JSON.stringify(row6))}, box ${short(JSON.stringify(box6))} (should be ${short(JSON.stringify(want6))})`, pic6)) check(`Dismiss doesn't change the site list: with the admin's ${SD} saved meanwhile, Dismiss clears only the notice and the owner's box shows all ${want6.length} sites`, pic6);

      // 5. 19 shown, the 20th saved by the admin meanwhile: Add it says the list is full and shows the 20.
      const many = Array.from({ length: 19 }, (_, i) => `https://full${i + 1}-r5.example`);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = NULL, refused_count = 0, refused_at = NULL WHERE account_id = $1`, [acct(), [bare, ...many.slice(0, 18)]]);
      await sleep(5500);
      await postForm(other, { name: 'R5 Other Full', phone: '9844500953' });
      await poll(formRow, (r) => r?.refused_origin === other, 15_000);
      await settingsPage(p);
      await settingsPage(a);
      const shown19 = (await boxSites(p)).length;
      await aBox.fill([bare, ...many].join('\n'));
      const aSaved20 = await actToast(a, SET.saved, () => a.getByTestId('website-form-save').click());
      await poll(formRow, (r) => r?.allowed_origins.length === 20, 6000);
      await p.getByTestId('website-form-refused').scrollIntoViewIfNeeded().catch(() => {});
      const full = await actToast(p, SET.listFull, () => p.getByTestId('website-form-refused-add').click());
      const row7 = await formRow();
      const box7 = await poll(() => boxSites(p), (b) => b.length === 20 && b.includes(many[18]), 6000);
      const stillNotice = await p.getByTestId('website-form-refused').count();
      const pic7 = await snap(p, 'owner', 'two-add-it-list-full', `19 shown, the admin saved the 20th; Add it: "${full ? SET.listFull : 'no message'}"; box ${box7.length} sites, notice still there ${stillNotice}`);
      await pBox.scrollIntoViewIfNeeded().catch(() => {});
      const pic7b = await snap(p, 'owner', 'two-add-it-list-full-box', `The box after "list full": ${box7.length} sites, the admin's ${many[18]} among them ${box7.includes(many[18])}`);
      note(`Two people 5 (full): shown ${shown19}; admin toast ${aSaved20}; full toast ${full}; DB ${row7?.allowed_origins.length} sites, refused ${short(String(row7?.refused_origin))}; box ${box7.length}`);
      if (soft(shown19 === 19 && aSaved20 && full && row7?.allowed_origins.length === 20 && row7.allowed_origins.includes(many[18]) && !row7.allowed_origins.includes(other) && row7.refused_origin === other && box7.length === 20 && box7.includes(many[18]) && stillNotice === 1, 'MEDIUM', `19 shown / 20 saved, Add it: shown ${shown19}, admin saved ${aSaved20}, toast ${full}, DB ${row7?.allowed_origins.length} (20th ${row7?.allowed_origins.includes(many[18])}, refused ${short(String(row7?.refused_origin))}), box ${box7.length}, notice ${stillNotice}`, pic7)) check(`19 sites shown and the admin saved the 20th: Add it says "${SET.listFull}", changes nothing, the box now shows the 20 saved sites and the notice stays`, pic7b);

      // 6. Save with 21 sites: the list is full, nothing saved.
      await pBox.fill([bare, ...many, 'https://one-too-many-r5.example'].join('\n'));
      const full21 = await actToast(p, SET.listFull, () => p.getByTestId('website-form-save').click());
      const row8 = await formRow();
      const pic8 = await snap(p, 'owner', 'two-save-21', `Save with 21 sites: "${full21 ? SET.listFull : 'no message'}"; saved ${row8?.allowed_origins.length}`);
      if (soft(full21 && row8?.allowed_origins.length === 20, 'LOW', `Save with 21: toast ${full21}, DB ${row8?.allowed_origins.length}`, pic8)) check(`Save with 21 sites says "${SET.listFull}" and saves nothing`, pic8);
      await sql.query(`UPDATE website_forms SET allowed_origins = $2, refused_origin = NULL, refused_count = 0, refused_at = NULL WHERE account_id = $1`, [acct(), [bare]]);
    });
    await a.context().close();
    await p.context().close();
  }, 480_000);
});

// ---------------------------------------------------------------- 2. known person, limits

describe('a known person and the limits', () => {
  it('Kavya (WhatsApp, open card) posts 3 times: notes, no duplicates, nobody told; the card Activity shows each note (M2); the 4th and an es 5th say "already got your messages" (L2)', async () => {
    const v = await newPage(null, { phone: true, scheme: 'light' });
    await step('known person', v, async () => {
      const toldBefore = Number((await sql.query(`SELECT count(*) n FROM notifications WHERE account_id = $1 AND type IN ('website_lead','website_lead_summary')`, [acct()])).rows[0].n);
      await sleep(5500);
      await v.goto(`${bare}/`);
      const msgs = ['R5 Do you have morning slots?', 'R5 Is the plan veg friendly?', 'R5 Can I pay monthly?'];
      const said: string[] = [];
      for (const m of msgs) said.push(await sendSnippet(v, { name: 'Somebody Else', phone: '98445 00001', email: 'kavya.r5@example.com', message: m }));
      const pic1 = await snap(v, 'visitor', 'known-3-sent', `Phone: a known person sends 3 messages: ${said.map((s) => `"${s}"`).join(', ')}`);
      const answer = v.waitForResponse((r) => r.url().includes('/api/forms/') && r.request().method() === 'POST', { timeout: 15_000 });
      const said4 = await sendSnippet(v, { name: 'Somebody Else', phone: '98445 00001', message: 'R5 Hello, a 4th time' });
      const res4 = await answer;
      const body4 = await res4.text().catch(() => '');
      const pic2 = await snap(v, 'visitor', 'known-4th', `Phone: the 4th post in the hour (HTTP ${res4.status()}): "${said4}"`);
      await v.goto(`${bare}/es`);
      const said5 = await sendSnippet(v, { name: 'Alguien', phone: '98445 00001', message: 'R5 Hola, una 5ª vez' }, ES_SNIP);
      const pic3 = await snap(v, 'visitor', 'known-5th-es', `Phone, the Spanish snippet: a 5th post: "${said5}"`);
      await sleep(1000);
      const n = await notesOf(ids.kavya);
      const fromForm = n.filter((x) => x.startsWith(`${NOTE_PREFIX}\n`));
      const c = await contactByPhone(KAVYA.wa);
      const dup = await contactsWithPhone(KAVYA.wa);
      const deals = await dealsOf(ids.kavya);
      const toldAfter = Number((await sql.query(`SELECT count(*) n FROM notifications WHERE account_id = $1 AND type IN ('website_lead','website_lead_summary')`, [acct()])).rows[0].n);
      note(`Known person: ${JSON.stringify(said)}; 4th ${res4.status()} ${body4} → "${said4}"; es 5th "${said5}"; notes ${JSON.stringify(fromForm)}; contacts with the number ${dup}; cards ${deals.length}; notices ${toldBefore} → ${toldAfter}; contact ${JSON.stringify(c)}`);
      if (soft(said.every((s) => s === SNIP.thanks) && same(fromForm, msgs.map((m) => `${NOTE_PREFIX}\n${m}`)), 'HIGH', `Known person's 3 posts: ${JSON.stringify(said)}, notes ${JSON.stringify(fromForm)}`, pic1) &&
        soft(dup === 1 && deals.length === 1 && c?.name === KAVYA.name && c?.lead_source === 'whatsapp' && c?.email === null, 'MEDIUM', `Known person duplicated or changed: contacts ${dup}, cards ${deals.length}, contact ${JSON.stringify(c)}`, pic1) &&
        soft(toldAfter === toldBefore, 'MEDIUM', `A known person's repeat posts notified someone (${toldBefore} → ${toldAfter})`, pic1)) check(`A known person (${KAVYA.name}) sends 3 messages with another name and an email typed: each "${SNIP.thanks}", each a note "From the website form:", still one contact and one card, name, email and source unchanged, nobody notified`, pic1);
      if (soft(res4.status() === 429 && said4 === SNIP.alreadyReceived && !/new lead/i.test(body4), 'LOW', `L2: the 4th post: HTTP ${res4.status()} ${body4}, the form says "${said4}"`, pic2)) check(`L2: the 4th post in the hour gets 429 (reason "person") and the visitor reads "${said4}"; nothing calls them a new lead`, pic2);
      if (soft(said5 === ES_SNIP.alreadyReceived, 'LOW', `L2: the Spanish snippet's 5th post says "${said5}" (expected "${ES_SNIP.alreadyReceived}")`, pic3)) check(`L2: the Spanish snippet says "${said5}"`, pic3);
      soft(fromForm.length === 3, 'MEDIUM', `The refused 4th/5th posts were saved anyway: ${fromForm.length} notes`);

      // M2: the card's Activity (owner, laptop) and the Notes filter.
      const p = await newPage(people.owner);
      await p.goto(`${app()}/boards`);
      await oppBoard(p).waitFor({ timeout: 20_000 });
      await openOppCard(p, ids.kavyaDeal);
      await p.getByTestId('enquiry-tab-activity').click();
      await activityLines(p).first().waitFor({ timeout: 15_000 });
      const lines = await poll(() => lineTexts(p), (l) => l.filter((x) => x.includes('Website form added a note')).length >= 3, 8000);
      const pic4 = await snap(p, 'owner', 'known-activity', `Kavya's card Activity: ${lines.filter((x) => x.includes('Website form')).length} "Website form added a note" lines`);
      await p.getByTestId('card-activity-filter-note').click();
      await p.waitForTimeout(600);
      const noteLines = await lineTexts(p);
      const pic5 = await snap(p, 'owner', 'known-activity-notes', `The Notes filter: ${JSON.stringify(noteLines)}`);
      note(`Kavya's Activity: ${JSON.stringify(lines)}; Notes filter: ${JSON.stringify(noteLines)}`);
      if (soft(lines.filter((x) => x.includes('Website form added a note')).length === 3, 'MEDIUM', `M2: Kavya's card Activity: ${JSON.stringify(lines)}`, pic4) &&
        soft(noteLines.filter((x) => x.includes('Website form added a note')).length === 3, 'LOW', `M2: the Notes filter shows ${JSON.stringify(noteLines)}`, pic5)) check('M2: the card\'s Activity shows "Website form added a note" for each of the 3 messages, and the Notes filter keeps them', pic4);
      const detail = await p.getByTestId('card-activity').innerText().catch(() => '');
      if (!msgs.every((m) => detail.includes(m))) note(`The Activity lines don't show the note text itself (${msgs.filter((m) => detail.includes(m)).length}/3 messages readable there)`);
      await p.context().close();

      // The agent Kavya's chat is assigned to: what does their card Activity show?
      const ag = await newPage(people.agent, { phone: true });
      await ag.goto(`${app()}/boards`);
      await oppBoard(ag).waitFor({ timeout: 20_000 });
      const seen = await oppBoard(ag).locator(`[data-card-id="${ids.kavyaDeal}"]`).count();
      if (seen) {
        await openOppCard(ag, ids.kavyaDeal);
        await ag.getByTestId('enquiry-tab-activity').click();
        await activityLines(ag).first().waitFor({ timeout: 15_000 });
        const al = await poll(() => lineTexts(ag), (l) => l.filter((x) => x.includes('Website form added a note')).length >= 3, 6000);
        await animationsDone(ag);
        const small = await smallTargets(ag, '[data-testid="card-activity"]');
        const picAg = await snap(ag, 'agent', 'phone-known-activity', `Phone: the assigned agent's view of Kavya's Activity: ${al.filter((x) => x.includes('Website form')).length} website-form notes`);
        note(`Agent phone Activity: ${JSON.stringify(al)}; under 44px: ${small.join('; ') || 'none'}`);
        if (soft(al.filter((x) => x.includes('Website form added a note')).length === 3, 'LOW', `The assigned agent's card Activity shows ${JSON.stringify(al)}`, picAg)) check('The agent assigned to Kavya\'s chat sees the same 3 "Website form added a note" lines on a phone', picAg);
      } else note('The agent assigned to Kavya\'s chat has no Kavya card on the board (card not assigned to them)');
      await ag.context().close();
    });
    await v.context().close();
  }, T);

  it('a visitor over the per-minute limit reads "We can\'t take more messages right now", in English and Spanish', async () => {
    const v = await newPage(null);
    await step('busy', v, async () => {
      const ip = '198.19.200.7';
      await v.route('**/api/forms/**', async (route) => {
        await route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } });
      });
      const s: number[] = [];
      for (let i = 0; i < 10; i++) s.push((await postForm(bare, { name: `R5 Busy ${i}`, phone: '12' }, ip)).status);
      await v.goto(`${bare}/`);
      const said = await sendSnippet(v, { name: 'R5 Busy Visitor', phone: '98445 00960', message: 'Hi' });
      const pic1 = await snap(v, 'visitor', 'busy', `The same visitor's 11th post in a minute: "${said}"`);
      await v.goto(`${bare}/es`);
      const saidEs = await sendSnippet(v, { name: 'R5 Busy Visitor', phone: '98445 00960', message: 'Hola' }, ES_SNIP);
      const pic2 = await snap(v, 'visitor', 'busy-es', `The Spanish snippet, same visitor: "${saidEs}"`);
      const saved = await contactByPhone('919844500960');
      note(`Per-minute limit: first 10 ${JSON.stringify(s)}; then "${said}" / "${saidEs}"; saved ${!!saved}`);
      if (soft(said === SNIP.busy && saidEs === ES_SNIP.busy && !saved, 'LOW', `Over the per-minute limit the visitor reads "${said}" / "${saidEs}" (saved ${!!saved})`, pic1)) check(`Over the per-minute limit the visitor reads "${said}" (Spanish "${saidEs}") and nothing is saved`, pic2);
    });
    await v.context().close();
  }, T);

  it('one visitor written in different address spellings counts once for the per-visitor limit: IPv6 long/short/upper case/bracketed through CloudFront, IPv4 plain, with a port, as ::ffff: and in hex', async () => {
    const v = await newPage(null, { phone: true, scheme: 'light' });
    await step('address spellings', v, async () => {
      const EDGE = '203.0.113.9';
      const no429 = (s: number[]) => s.every((x) => x !== 429);
      // A: IPv6 through CloudFront (X-Forwarded-For "<visitor>, <edge>", CloudFront-Viewer-Address "<visitor>:<port>").
      const L = '2001:0db8:85a3:0000:0000:0000:0000:0042';
      const S = '2001:db8:85a3::42';
      const U = '2001:DB8:85A3:0:0:0:0:42';
      const six: Record<string, string>[] = [
        { 'x-forwarded-for': `${L}, ${EDGE}`, 'cloudfront-viewer-address': `${S}:443` },
        { 'x-forwarded-for': `${S}, ${EDGE}`, 'cloudfront-viewer-address': `${L}:51234` },
        { 'x-forwarded-for': `${U}, ${EDGE}`, 'cloudfront-viewer-address': `${S}:80` },
        { 'x-forwarded-for': `[${S}]:443, ${EDGE}`, 'cloudfront-viewer-address': `${U}:443` },
        { 'x-forwarded-for': `${L}, ${EDGE}`, 'cloudfront-viewer-address': `${L}:443` },
      ];
      const sA: number[] = [];
      for (let i = 0; i < 10; i++) sA.push((await postFormHeaders(bare, { name: `R5 Six ${i}`, phone: '12' }, six[i % six.length])).status);
      // The 11th and 12th from the visitor's own phone browser, in yet another spelling.
      await v.route('**/api/forms/**', (route) =>
        route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': `2001:db8:85a3:0:0:0::42, ${EDGE}`, 'cloudfront-viewer-address': '2001:0DB8:85A3::0042:61000' } }),
      );
      await v.goto(`${bare}/`);
      const said = await sendSnippet(v, { name: 'R5 Six Visitor', phone: '98445 00961', message: 'Hi from IPv6' });
      const pic1 = await snap(v, 'visitor', 'busy-ipv6-spellings', `Phone: the 11th post in a minute from one IPv6 visitor written 6 ways: "${said}"`);
      await v.goto(`${bare}/es`);
      const saidEs = await sendSnippet(v, { name: 'R5 Six Visitor', phone: '98445 00961', message: 'Hola' }, ES_SNIP);
      const pic2 = await snap(v, 'visitor', 'busy-ipv6-spellings-es', `Phone, Spanish snippet, same IPv6 visitor: "${saidEs}"`);
      const ctrlA = (await postFormHeaders(bare, { name: 'R5 Other Six', phone: '12' }, { 'x-forwarded-for': `2001:db8:85a3::43, ${EDGE}`, 'cloudfront-viewer-address': '2001:db8:85a3::43:443' })).status;
      const savedA = await contactByPhone('919844500961');
      note(`IPv6 spellings: first 10 ${JSON.stringify(sA)}; 11th (browser) "${said}", 12th (es) "${saidEs}"; another IPv6 visitor ${ctrlA}; saved ${!!savedA}`);
      if (soft(no429(sA) && said === SNIP.busy && saidEs === ES_SNIP.busy && ctrlA !== 429 && !savedA, 'MEDIUM', `One IPv6 visitor in 6 spellings was not counted as one: first 10 ${JSON.stringify(sA)}, 11th "${said}", es "${saidEs}", another visitor ${ctrlA}, saved ${!!savedA}`, pic1)) check(`One IPv6 visitor written long, short, upper case and bracketed (CloudFront viewer header vs X-Forwarded-For differing each time) counts as one: the 11th reads "${said}" (Spanish "${saidEs}"), another IPv6 visitor still gets through`, pic1);

      // B: IPv4 plain, with a port, ::ffff:, hex ::ffff:, bracketed with a port; with and without CloudFront.
      const ip4 = '198.51.100.77';
      const four: Record<string, string>[] = [
        { 'x-forwarded-for': ip4 },
        { 'x-forwarded-for': `${ip4}:4431` },
        { 'x-forwarded-for': `::ffff:${ip4}` },
        { 'x-forwarded-for': '::ffff:c633:644d' },
        { 'x-forwarded-for': `[::ffff:${ip4}]:8080` },
        { 'x-forwarded-for': `::ffff:${ip4}, ${EDGE}`, 'cloudfront-viewer-address': `${ip4}:443` },
        { 'x-forwarded-for': `${ip4}, ${EDGE}`, 'cloudfront-viewer-address': `::ffff:${ip4}:5000` },
      ];
      const sB: number[] = [];
      for (let i = 0; i < 10; i++) sB.push((await postFormHeaders(bare, { name: `R5 Four ${i}`, phone: '12' }, four[i % four.length])).status);
      const eleventh = await postFormHeaders(bare, { name: 'R5 Four 11', phone: '12' }, { 'x-forwarded-for': `::FFFF:${ip4}` });
      const body11 = await eleventh.text().catch(() => '');
      const ctrlB = (await postFormHeaders(bare, { name: 'R5 Other Four', phone: '12' }, { 'x-forwarded-for': '198.51.100.78' })).status;
      note(`IPv4 spellings: first 10 ${JSON.stringify(sB)}; 11th (::FFFF:) ${eleventh.status} ${body11.slice(0, 120)}; another IPv4 visitor ${ctrlB}`);
      if (soft(no429(sB) && eleventh.status === 429 && ctrlB !== 429, 'MEDIUM', `One IPv4 visitor in 7 spellings was not counted as one: first 10 ${JSON.stringify(sB)}, 11th ${eleventh.status} ${body11.slice(0, 80)}, another visitor ${ctrlB}`, pic2)) check(`One IPv4 visitor written plain, with a port, as ::ffff: (dotted and hex), bracketed, with and without the CloudFront header, counts as one: the 11th gets 429; another visitor still gets through`, pic2);
    });
    await v.context().close();
  }, T);
});

// ---------------------------------------------------------------- 3. new people and the summary notice

describe('new website leads and the summary past five an hour', () => {
  it('9 new people in the hour, the last 4 at the same moment: 5 single notices, then exactly one summary per owner/admin counting 4; agent and viewer none; badge right after a reload; opening it marks it read; a 10th raises it to 5 and makes it unread again', async () => {
    const p = await newPage(people.owner);
    const ad = await newPage(people.admin, { phone: true });
    await step('summary', p, async () => {
      // Start the hour's count afresh: earlier tests in this file sent website leads.
      await sql.query(`UPDATE website_forms SET notice_count = 0, notice_hour_started_at = now() WHERE account_id = $1`, [acct()]);
      const since = (await sql.query(`SELECT now() AS t`)).rows[0].t as Date;
      const sums = () =>
        sql
          .query(`SELECT user_id, title, read_at FROM notifications WHERE account_id = $1 AND type = 'website_lead_summary' AND created_at >= $2 ORDER BY user_id`, [acct(), since])
          .then((r) => r.rows as { user_id: string; title: string; read_at: string | null }[]);
      await sleep(5500);
      const lead = (i: number) => ({ name: `R5 Burst Lead ${i}`, wa: `9198445010${String(i).padStart(2, '0')}` });
      const send = (i: number) =>
        postForm(bare, { name: lead(i).name, phone: lead(i).wa.slice(2), email: `burst${i}.r5@example.com`, message: `R5 burst message ${i}`, page_url: `${bare}/offer?utm_source=instagram` });
      const want = [people.owner.id, people.admin.id].sort();
      const contactIds: (string | undefined)[] = [];
      for (let i = 1; i <= 5; i++) {
        const r = await send(i);
        if (r.status !== 200) note(`Burst lead ${i}: HTTP ${r.status} ${await r.text().catch(() => '')}`);
        const c = await poll(() => contactByPhone(lead(i).wa), (x) => !!x, 8000);
        contactIds.push(c?.id);
        if (c) await poll(() => noticesFor(c.id), (x) => x.length >= 2, 8000);
      }
      // Leads 6 to 9 at the same moment, from four visitors.
      const res = await Promise.all([6, 7, 8, 9].map(send));
      for (const i of [6, 7, 8, 9]) contactIds.push((await poll(() => contactByPhone(lead(i).wa), (x) => !!x, 8000))?.id);
      await poll(sums, (r) => r.length >= 2 && r.every((x) => x.title === '4'), 12_000);
      await sleep(1500);
      const s1 = await sums();
      const plain = await Promise.all(contactIds.map((id) => (id ? noticesFor(id) : Promise.resolve([] as string[]))));
      const cards = await Promise.all(contactIds.map((id) => (id ? dealsOf(id) : Promise.resolve([]))));
      const others = Number((await sql.query(`SELECT count(*) n FROM notifications WHERE user_id = ANY($1::uuid[]) AND type IN ('website_lead','website_lead_summary')`, [[people.agent.id, people.viewer.id]])).rows[0].n);
      const who = (id: string) => Object.entries(people).find(([, c]) => c.id === id)?.[0] ?? id;
      note(`Summary: posts 6-9 ${res.map((r) => r.status).join('/')}; plain notices per lead ${JSON.stringify(plain.map((x) => x.length))}; summaries ${JSON.stringify(s1.map((s) => [who(s.user_id), s.title, !!s.read_at]))}; agent/viewer notices ${others}`);
      soft(res.every((r) => r.status === 200) && contactIds.every(Boolean) && cards.every((c) => c.length === 1 && c[0].lead_source === 'website'), 'HIGH', `Not every new website lead got a contact and a Website card: posts ${res.map((r) => r.status).join('/')}, cards ${JSON.stringify(cards.map((c) => c.length))}`);
      const firstFive = plain.slice(0, 5).every((x) => same(x, want));
      const restNone = plain.slice(5).every((x) => x.length === 0);
      const oneEach = s1.length === 2 && same(s1.map((s) => s.user_id).sort(), want) && s1.every((s) => s.title === '4' && !s.read_at);
      const title = (n: number) => en.Notifications.websiteLeadsSummaryTitle.replace(/\{count, plural, one \{# more website lead\} other \{# more website leads\}\}/, n === 1 ? '1 more website lead' : `${n} more website leads`);
      await p.goto(`${app()}/notifications`);
      const item = p.getByText(title(4), { exact: true }).first();
      const shown = await item.waitFor({ timeout: 20_000 }).then(() => true, () => false);
      await settle(p);
      const body = await p.locator('main').innerText();
      const singles = (body.match(/New website lead: R5 Burst Lead/g) ?? []).length;
      const items = await p.getByText(/more website leads? in the last hour/).count();
      const dbUnread = await unreadInDb(people.owner.id);
      const badge = await badgeText(p);
      const ptr = await notPointer(p, 'main');
      const pic1 = await snap(p, 'owner', 'notifications-summary-4-at-once', `Owner › Notifications after 9 website leads (4 at once): ${singles} single notices, ${items} summary "${shown ? title(4) : 'none'}"; badge "${badge}", unread in the database ${dbUnread}`);
      const badgeWant = dbUnread > 9 ? '9+' : String(dbUnread);
      if (soft(firstFive && restNone && oneEach && others === 0, 'HIGH', `Leads 6-9 at once past five: plain notices ${JSON.stringify(plain.map((x) => x.length))}, summaries ${JSON.stringify(s1.map((s) => [who(s.user_id), s.title, !!s.read_at]))}, agent/viewer ${others}`, pic1) &&
        soft(shown && items === 1 && singles === 5 && body.includes(en.Notifications.websiteLeadsSummaryBody), 'MEDIUM', `Notifications page: summary "${title(4)}" shown ${shown}, summary items ${items}, single notices ${singles}`, pic1)) check(`4 website leads at the same moment after 5: owner and admin each have exactly one unread "${title(4)}" and 5 single notices; no single notice for the 4; agent and viewer none`, pic1);
      if (soft(badge === badgeWant, 'MEDIUM', `Menu badge after loading Notifications reads "${badge}", the database has ${dbUnread} unread`, pic1)) check(`The menu badge reads "${badge}", matching the ${dbUnread} unread in the database`, pic1);
      soft(ptr.length === 0, 'LOW', `Notifications page controls without the hand cursor: ${ptr.join('; ')}`, pic1);

      // The admin on a phone sees one summary too.
      await ad.goto(`${app()}/notifications`);
      const adShown = await ad.getByText(title(4), { exact: true }).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
      const adItems = await ad.getByText(/more website leads? in the last hour/).count();
      const adSmall = await smallTargets(ad, 'main');
      const picAd = await snap(ad, 'admin', 'phone-notifications-summary', `Phone: the admin's Notifications: ${adItems} summary "${adShown ? title(4) : 'none'}"`);
      note(`Admin phone Notifications: shown ${adShown}, items ${adItems}; under 44px: ${adSmall.join('; ') || 'none'}`);
      if (soft(adShown && adItems === 1, 'MEDIUM', `The admin's phone Notifications: summary shown ${adShown}, items ${adItems}`, picAd)) check(`Phone: the admin's Notifications shows the one "${title(4)}"`, picAd);

      // Open it: the board filtered to Website with the 9 new cards; it is marked read.
      let opened = '';
      if (shown) {
        await item.click();
        await p.waitForURL(/\/boards\?source=website/, { timeout: 15_000 }).catch(() => {});
        opened = p.url().replace(app(), '');
        await oppBoard(p).waitFor({ timeout: 15_000 }).catch(() => {});
        await p.waitForTimeout(800);
      }
      const onBoard = await boardCards(p).catch(() => []);
      const burstIds = new Set(cards.map((c) => c[0]?.id));
      const burstShown = onBoard.filter((c) => burstIds.has(c.id)).length;
      const pic2 = await snap(p, 'owner', 'summary-opened-board', `The summary opened ${opened}: ${burstShown}/9 new cards, chips ${[...new Set(onBoard.map((c) => c.label))].join(', ')}`);
      if (soft(/\/boards\?source=website/.test(opened) && burstShown === 9 && onBoard.every((c) => c.source === 'website'), 'MEDIUM', `The summary opened "${opened}", new cards shown ${burstShown}/9, chips ${JSON.stringify([...new Set(onBoard.map((c) => c.source))])}`, pic2)) check('Tapping the summary opens the Opportunity board filtered to Website: all 9 new cards, every chip "Website"', pic2);
      const afterOpen = await poll(sums, (r) => !!r.find((s) => s.user_id === people.owner.id)?.read_at, 6000);
      const ownerRead = !!afterOpen.find((s) => s.user_id === people.owner.id)?.read_at;
      const adminUnread = !afterOpen.find((s) => s.user_id === people.admin.id)?.read_at;
      if (soft(ownerRead && adminUnread, 'LOW', `Opening the summary: owner's marked read ${ownerRead}, admin's still unread ${adminUnread}`, pic2)) check('Opening the summary marks the owner\'s read and leaves the admin\'s unread', pic2);

      // Mark all as read, then a 10th lead.
      await p.goto(`${app()}/notifications`);
      await p.getByRole('button', { name: en.Notifications.markAllRead }).click({ timeout: 15_000 }).catch(() => {});
      await poll(() => unreadInDb(people.owner.id), (n) => n === 0, 8000);
      await p.reload();
      await settle(p);
      const badge0 = await badgeText(p);
      const r10 = await send(10);
      const after10 = await poll(sums, (r) => r.length >= 2 && r.every((x) => x.title === '5' && !x.read_at), 10_000);
      const c10 = await poll(() => contactByPhone(lead(10).wa), (x) => !!x, 6000);
      const plain10 = c10 ? (await noticesFor(c10.id)).length : -1;
      await p.reload();
      const shown5 = await p.getByText(title(5), { exact: true }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      await settle(p);
      const badge1 = await badgeText(p);
      const unread10 = await unreadInDb(people.owner.id);
      const items5 = await p.getByText(/more website leads? in the last hour/).count();
      const pic3 = await snap(p, 'owner', 'notifications-summary-10th', `After Mark all as read (badge "${badge0}") and a 10th lead (HTTP ${r10.status}): "${shown5 ? title(5) : 'not updated'}", ${items5} summary item, badge "${badge1}" right after the reload`);
      note(`10th lead: ${r10.status}; summaries ${JSON.stringify(after10.map((s) => [who(s.user_id), s.title, !!s.read_at]))}; plain notices ${plain10}; badge before "${badge0}", after "${badge1}"; unread ${unread10}`);
      if (soft(after10.length === 2 && after10.every((x) => x.title === '5' && !x.read_at) && plain10 === 0 && shown5 && items5 === 1, 'MEDIUM', `A 10th lead: summaries ${JSON.stringify(after10.map((s) => [who(s.user_id), s.title, !!s.read_at]))}, single notices ${plain10}, page shows "${title(5)}" ${shown5}, items ${items5}`, pic3)) check(`A 10th lead after the summary was read: it reads "${title(5)}" and is unread again for the owner and the admin; no single notice; still one summary item`, pic3);
      if (soft(badge0 === '' && badge1 === '1' && unread10 === 1, 'MEDIUM', `Badge: after Mark all as read "${badge0}" (want none), after the 10th lead and a reload "${badge1}" (want "1", unread ${unread10})`, pic3)) check('The menu badge: none after Mark all as read, "1" right after a reload once the 10th lead made the summary unread again', pic3);
    });
    await ad.context().close();
    await p.context().close();
  }, 360_000);
});

// ---------------------------------------------------------------- 4. source per channel

describe('lead source per channel on cards, Contacts and Activity', () => {
  it('a new WhatsApp chat and a Meta ad chat get their source; every source shows on the board, in Contacts and in Activity', async () => {
    const p = await newPage(people.owner);
    await step('per channel', p, async () => {
      const s1 = await waMessage('919844500970', 'R5 Wasim WhatsApp', 'Hi, saw your reel');
      const s2 = await waMessage('919844500971', 'R5 Aditi Ad', 'Interested in the offer', { id: '1204440099', headline: 'R5 Shred in 30 days' });
      const wa = await poll(() => contactByPhone('919844500970'), (c) => !!c);
      const adC = await poll(() => contactByPhone('919844500971'), (c) => !!c);
      const waD = wa ? await poll(() => dealsOf(wa.id), (d) => d.length > 0) : [];
      const adD = adC ? await poll(() => dealsOf(adC.id), (d) => d.length > 0) : [];
      ids.waDeal = waD[0]?.id ?? '';
      ids.adDeal = adD[0]?.id ?? '';
      if (soft(s1 === 200 && s2 === 200 && wa?.lead_source === 'whatsapp' && waD[0]?.lead_source === 'whatsapp' && adC?.lead_source === 'meta_ad' && adD[0]?.lead_source === 'meta_ad', 'HIGH', `Webhook leads: ${s1}/${s2}, WhatsApp ${JSON.stringify([wa?.lead_source, waD[0]?.lead_source])}, ad ${JSON.stringify([adC?.lead_source, adD[0]?.lead_source])}`)) check('A new WhatsApp chat gets source WhatsApp (contact and card); a chat that starts from a Meta ad gets Meta ad');

      // Board chips.
      await p.goto(`${app()}/boards`);
      await oppBoard(p).waitFor({ timeout: 20_000 });
      await p.waitForTimeout(800);
      const cards = await boardCards(p);
      const wantSrc: Record<string, string> = {
        [ids.kavyaDeal]: 'whatsapp', [ids.meeraDeal]: 'meta_ad', [ids.leenaDeal]: 'meta_lead_form', [ids.rohanDeal]: 'referral',
        [ids.manavDeal]: 'manual', [ids.ishaanDeal]: 'import', [ids.ojasDeal]: 'other', [ids.webDeal]: 'website', [ids.waDeal]: 'whatsapp', [ids.adDeal]: 'meta_ad',
      };
      const wrong = Object.entries(wantSrc).filter(([id, s]) => {
        const c = cards.find((x) => x.id === id);
        return !c || c.source !== s || c.label !== SRC[s];
      });
      const pic1 = await snap(p, 'owner', 'board-chips', `Opportunity board: chips ${[...new Set(cards.map((c) => c.label))].join(', ')}`);
      if (soft(wrong.length === 0, 'MEDIUM', `Board chips wrong for ${JSON.stringify(wrong.map(([id, s]) => ({ want: SRC[s], got: cards.find((c) => c.id === id) })))}`, pic1)) check(`Opportunity board: every card's chip names its channel (${Object.values(SRC).join(', ')})`, pic1);

      // Activity for three channels.
      const want: [string, string, string][] = [
        [ids.waDeal, 'created the card from a WhatsApp message', 'wa'],
        [ids.adDeal, 'created the card from a Meta ad', 'ad'],
        [ids.webDeal, 'created the card', 'web'],
      ];
      for (const [deal, text, tag] of want) {
        if (!deal) continue;
        const lines = await openActivity(p, deal);
        const pic = await snap(p, 'owner', `activity-${tag}`, `Activity of the ${tag} card: ${JSON.stringify(lines.slice(-2))}`);
        if (soft(lines.some((l) => l.includes(text)), 'LOW', `Activity of the ${tag} card lacks "${text}": ${JSON.stringify(lines)}`, pic)) check(`Activity of the ${tag} card reads "${lines.find((l) => l.includes(text))}"`, pic);
        await closeSheet(p);
      }
      // A card from the website form (made in the burst test): its creator line.
      const burst = await contactByPhone('919844501001');
      const burstDeal = burst ? (await dealsOf(burst.id))[0]?.id : '';
      if (burstDeal) {
        const lines = await openActivity(p, burstDeal);
        const pic = await snap(p, 'owner', 'activity-website-form', `Activity of a card the form opened: ${JSON.stringify(lines)}`);
        if (soft(lines.some((l) => l.includes('Website form created the card from the website form')) && lines.some((l) => l.includes('Website form added a note')), 'LOW', `Activity of a website-form card: ${JSON.stringify(lines)}`, pic)) check('A card the form opened reads "Website form created the card from the website form" and "Website form added a note" (its message)', pic);
        await closeSheet(p);
      }

      // Contacts chips and the source filter.
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).locator('tr').first().waitFor({ timeout: 20_000 });
      await p.waitForTimeout(600);
      const rows: [string, string][] = [[KAVYA.name, 'whatsapp'], [MEERA.name, 'meta_ad'], [LEENA.name, 'meta_lead_form'], [ROHAN.name, 'referral'], [MANAV.name, 'manual'], [ISHAAN.name, 'import'], [OJAS.name, 'other'], [WEB.name, 'website'], ['R5 Wasim WhatsApp', 'whatsapp'], ['R5 Aditi Ad', 'meta_ad']];
      const got = await Promise.all(rows.map(async ([n]) => rowChip(p, n)));
      const bad = rows.filter(([, s], i) => got[i] !== SRC[s]).map(([n, s], i) => `${n}: want ${SRC[s]}, got "${got[i]}"`);
      const pic2 = await snap(p, 'owner', 'contacts-chips', `Contacts: chips ${[...new Set(got)].join(', ')}`);
      if (soft(bad.length === 0, 'MEDIUM', `Contacts chips wrong: ${bad.join('; ')}`, pic2)) check('Contacts: each row carries its channel chip (WhatsApp, Meta ad, Meta lead form, Referral, Added by hand, Imported, Other, Website)', pic2);
      await p.goto(`${app()}/contacts?source=website`);
      await p.waitForTimeout(1500);
      const webRows = await contactsTable(p).locator('tr').evaluateAll((trs) => trs.map((tr) => (tr.querySelector('[data-lead-source]')?.getAttribute('data-lead-source') ?? 'none')));
      const pic3 = await snap(p, 'owner', 'contacts-filter-website', `Contacts filtered to Website: ${webRows.length} rows`);
      if (soft(webRows.length >= 10 && webRows.every((s) => s === 'website'), 'LOW', `Contacts ?source=website rows: ${JSON.stringify(webRows)}`, pic3)) check(`Contacts filtered to Website lists only Website contacts (${webRows.length}, the form's new people among them)`, pic3);
    });
    await p.context().close();
  }, T);
});

// ---------------------------------------------------------------- 5. regression and standing rules

describe('regression: Boards, card drag, Activity, Contacts; shimmer; phone', () => {
  it('owner drags a card from New to Replied: it moves, keeps its chip, Activity says so', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('drag', p, async () => {
      await p.goto(`${app()}/boards`);
      await oppBoard(p).waitFor({ timeout: 20_000 });
      await p.waitForTimeout(800);
      const from: Locator = oppBoard(p).locator(`[data-card-draggable][data-card-id="${ids.meeraDeal}"]`).first();
      const target = oppColumn(p, ids.stage_replied);
      const consoleErrors: string[] = [];
      p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)); });
      await settle(p);
      await oppBoard(p).getByText(MEERA.name).first().waitFor({ timeout: 15_000 });
      const stageNow = async () => (await sql.query(`SELECT stage_id FROM deals WHERE id = $1`, [ids.meeraDeal])).rows[0].stage_id as string;
      const dragOnce = async (label: string, yFrac: number, drop: Locator, dropY: (b: { y: number; height: number }) => number) => {
        await from.scrollIntoViewIfNeeded();
        const a = (await from.boundingBox())!;
        const b = (await drop.boundingBox())!;
        const x = a.x + a.width / 2;
        const y = a.y + a.height * yFrac;
        const under = await p.evaluate(([px, py]) => {
          const el = document.elementFromPoint(px, py) as HTMLElement | null;
          return el ? `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 20)}" cursor ${getComputedStyle(el).cursor}` : 'nothing';
        }, [x, y] as const);
        await p.mouse.move(x, y);
        await p.mouse.down();
        await p.mouse.move(x + 10, y + 4, { steps: 3 });
        await p.mouse.move(b.x + b.width / 2, dropY(b), { steps: 24 });
        await p.waitForTimeout(400);
        const mid = `${String((shot += 1)).padStart(3, '0')}-owner-drag-mid-${label}.png`;
        await p.screenshot({ path: path.join(OUT, mid), animations: 'disabled' });
        shots.push(`| ${shot} | ${mid} | /boards | ${NAMES.owner} (owner): mid-drag (${label}), the mouse still pressed over Replied |`);
        const over = await p.evaluate(() => ({
          overlay: document.querySelectorAll('[data-dnd-overlay], [data-card-overlay], .dnd-overlay').length,
          dragging: document.querySelectorAll('[aria-pressed="true"][aria-roledescription], [data-dragging="true"]').length,
          outline: document.querySelectorAll('[data-card-stage-list].outline-dashed, [data-card-stage-list][class*="outline-primary"]').length,
        }));
        await p.mouse.up();
        const toast = await p.getByText(`Moved ${MEERA.name} to Replied`).first().waitFor({ timeout: 6000 }).then(() => true, () => false);
        const st = await poll(stageNow, (v) => v === ids.stage_replied, 5000);
        note(`Card drag "${label}" (press at ${Math.round(yFrac * 100)}% of the card, on ${under}; mid-drag ${JSON.stringify(over)} [${mid}]): toast ${toast}, moved ${st === ids.stage_replied}`);
        return st;
      };
      const list = target.locator('[data-card-stage-list]');
      // 1: as the activity test does (middle-low press, drop at the top of the stage list).
      let stage = await dragOnce('list-top', 0.7, list, (b) => b.y + 12);
      // 2: as the boards test does (card middle, drop in the column).
      if (stage !== ids.stage_replied) stage = await dragOnce('column', 0.5, target, (b) => b.y + Math.min(b.height / 2, 160));
      // 3: by keyboard (focus the card, space, arrow right, space).
      if (stage !== ids.stage_replied) {
        await from.focus().catch(() => {});
        await p.keyboard.press('Space');
        await p.waitForTimeout(300);
        await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(300);
        await p.keyboard.press('Space');
        stage = await poll(stageNow, (v) => v === ids.stage_replied, 6000);
        note(`Card move by keyboard: moved ${stage === ids.stage_replied}`);
      }
      note(`Console errors on the board during the drag: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
      await p.waitForTimeout(600);
      const inCol = await oppColumn(p, ids.stage_replied).locator(`[data-card-id="${ids.meeraDeal}"]`).count();
      const chip = await oppBoard(p).locator(`[data-card-id="${ids.meeraDeal}"] [data-lead-source]`).first().innerText().catch(() => '');
      const pic1 = await snap(p, 'owner', 'drag-moved', `Meera's card dragged to Replied: in column ${inCol}, chip "${chip}"`);
      const lines = await openActivity(p, ids.meeraDeal);
      const pic2 = await snap(p, 'owner', 'drag-activity', `Meera's Activity after the drag: ${JSON.stringify(lines.slice(-2))}`);
      if (soft(stage === ids.stage_replied && inCol === 1 && chip === SRC.meta_ad, 'MEDIUM', `Card drag: stage ${stage === ids.stage_replied ? 'Replied' : 'unchanged'}, in column ${inCol}, chip "${chip}"`, pic1) &&
        soft(lines.some((l) => l.includes('moved the card from New to Replied')), 'LOW', `Activity after the drag: ${JSON.stringify(lines)}`, pic2)) check(`Card drag still works: Meera's card moves New → Replied, keeps its "${chip}" chip, and Activity reads "${lines.find((l) => l.includes('moved the card'))}"`, pic2);
    });
    await p.context().close();
  }, T);

  it('shimmer, no loading words, while Settings and the board load', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await step('shimmer', p, async () => {
      let hold = true;
      await p.route('**/api/data**', async (route) => {
        if (hold) await sleep(3500);
        await route.continue().catch(() => {});
      });
      await p.goto(`${app()}/settings?tab=deals`, { waitUntil: 'domcontentloaded' });
      await p.getByTestId('website-form-card').waitFor({ timeout: 15_000 }).catch(() => {});
      await p.waitForTimeout(500);
      const sk = await p.getByTestId('website-form-card').locator('[data-slot="skeleton"], .animate-pulse, .skeleton-shimmer').count();
      const w1 = await visibleWord(p);
      const pic1 = await snap(p, 'owner', 'shimmer-settings', `Settings › Website form while its data is held back: ${sk} shimmer blocks, loading word ${w1 ?? 'none'}`);
      await p.goto(`${app()}/boards`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(1500);
      const skB = await p.locator('main [data-slot="skeleton"], main .animate-pulse, main .skeleton-shimmer').count();
      const w2 = await visibleWord(p);
      const pic2 = await snap(p, 'owner', 'shimmer-board', `Boards while its data is held back: ${skB} shimmer blocks, loading word ${w2 ?? 'none'}`);
      hold = false;
      if (soft(sk > 0 && !w1, 'LOW', `Website form card while loading: ${sk} shimmer blocks, word "${w1}"`, pic1)) check(`While it loads the Website form card shows ${sk} shimmer blocks and no loading words`, pic1);
      if (soft(skB > 0 && !w2, 'LOW', `Boards while loading: ${skB} shimmer blocks, word "${w2}"`, pic2)) check(`While it loads the board shows ${skB} shimmer blocks and no loading words`, pic2);
    });
    await p.context().close();
  }, T);

  it('phone (viewer and owner): the board and Contacts show the chips, no sideways scroll; the viewer has no edit button', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await step('phone', p, async () => {
      await p.goto(`${app()}/boards`);
      await oppBoard(p).waitFor({ timeout: 20_000 });
      await p.waitForTimeout(800);
      const side1 = await sidewaysOverflow(p);
      const chips = (await boardCards(p)).filter((c) => c.source !== 'none').length;
      const pic1 = await snap(p, 'viewer', 'phone-board', `Phone, viewer: the Opportunity board with ${chips} chips; sideways ${JSON.stringify(side1)}`);
      await openOppCard(p, ids.webDeal);
      const editBtn = await p.getByRole('button', { name: /change lead source/i }).count();
      const pic2 = await snap(p, 'viewer', 'phone-card-sheet', `Phone, viewer: a Website card's sheet; "Change lead source" buttons ${editBtn}`);
      await closeSheet(p);
      await p.goto(`${app()}/contacts`);
      await contactsTable(p).locator('tr').first().waitFor({ timeout: 20_000 }).catch(() => {});
      await p.waitForTimeout(600);
      const side2 = await sidewaysOverflow(p);
      const pic3 = await snap(p, 'viewer', 'phone-contacts', `Phone, viewer: Contacts; sideways ${JSON.stringify(side2)}`);
      if (soft(chips >= 10 && side1.document <= 1, 'MEDIUM', `Phone board: chips ${chips}, sideways ${JSON.stringify(side1)}`, pic1) &&
        soft(editBtn === 0, 'HIGH', `The viewer sees ${editBtn} "Change lead source" buttons`, pic2) &&
        soft(side2.document <= 1, 'MEDIUM', `Phone Contacts scrolls sideways: ${JSON.stringify(side2)}`, pic3)) check('Phone, viewer: board chips show, the card sheet has no "Change lead source", the board and Contacts don\'t scroll sideways', pic2);
    });
    await p.context().close();
  }, T);
});

describe('the whole run', () => {
  it('lists findings and page errors (soft: never fails the run)', () => {
    note(`Findings: ${findings.length}; uncaught page errors: ${pageErrors.length}`);
    writeReport();
    expect(checks.length).toBeGreaterThan(0);
  });
});
