// Lead source (part 5), end to end in a real Chromium on the production
// build (fresh Postgres, local AWS fakes).
//
// One account (money in rupees) with an owner, an agent and a viewer.
// On the Opportunity board: Priya Kapoor (WhatsApp, her chat is the
// agent's), Neha Gupta (a Meta ad) and Dev Malhotra (a referral, his card
// opened 20 days ago). On a second board, "Coaching renewals": Sana Iqbal
// (imported from a CSV) and Arjun Nair (added by hand), whose cards take
// the contact's source.
//
// In the browser: the chips on both boards, the inbox contact panel and
// Contacts; the owner changes Priya's card from WhatsApp to Referral
// (referred by Kabir Mehta, with a note) and the card's Activity shows
// it under Edits; the lead source filter on the Opportunity board, the
// custom board and Contacts; the website form in Settings (code, copy,
// allowed site) put on a stand-in coach website on another origin, where
// a visitor sends it for real: a contact and a card with source Website
// and the utm tags; a signed WhatsApp Cloud API webhook message from an
// ad gives a contact and card from "Meta ad" with the ad's headline; the
// Dashboard's "Leads by source" tile follows the period switch and opens
// the board filtered; the viewer sees the chips and no edit control.
// Laptop and phone, dark and light; hand cursor, 44px taps on the phone,
// uncaught page errors. Screenshots and a report.md go to
// e2e-screenshots/lead-source/.
//
// Round 2 (the tester's findings): the tile's headings measured over
// their own columns (laptop and phone); Spanish words swapped into the
// phone tile fit; a chunked post with no Content-Length is held to the
// 16 KB cap (413); with no website listed the form is off (403 for any
// site or none, and Settings says so); /contacts?source= opens Contacts
// filtered, and an account with no Opportunity board gets there from
// the tile.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/lead-source.browser.test.ts
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';

import { encrypt } from '@/lib/whatsapp/encryption';
import { HONEYPOT_FIELD } from '@/lib/lead-source/website-form';
import es from '../../messages/es.json';
import { createCoach, pgClient, type Coach } from '../session';
import { screenshotWholePage, sidewaysOverflow } from './app-frame';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/lead-source');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
const PNID = `e2e-pnid-ls-${randomUUID().slice(0, 8)}`;

type Role = 'owner' | 'agent' | 'viewer' | 'visitor' | 'solo';
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  agent: 'Ravi Agent',
  viewer: 'Vik Viewer',
  visitor: 'Website visitor',
  solo: 'Sol Solo',
};
const RENEWALS = ['Due soon', 'Reminded', 'Renewed', 'Not renewing'];
const AD_HEADLINE = 'New Year 12-week transformation';
const NEHA_AD = 'Diwali 21-day challenge';
const REFERRAL_NOTE = 'Met at the Bandra gym';
const VISITOR = { name: 'Meera Iyer', phone: '98116 00009', email: 'meera.iyer@example.com', message: 'Is the 12-week plan online?' };
const UTM = { utm_source: 'instagram', utm_medium: 'paid', utm_campaign: 'new-year-12wk' };
const ROHAN = { name: 'Rohan Desai', wa: '919811600010' };

const people = {} as Record<Exclude<Role, 'visitor' | 'solo'>, Coach>;
const sql = pgClient();
let browser: Browser;
let site: Server;
let siteOrigin = '';
/** The same coach site with www in front (round 3: www and the bare name are one site). */
let wwwOrigin = '';
let snippet = '';
let renewalsId = '';
let priyaDeal = '';
let priyaContact = '';
let priyaChat = '';
let kabir = '';
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
const notes: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Lead source (part 5): browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Notes (tap sizes, cursors, tile rows)',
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

async function settle(p: Page) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
}

async function snap(p: Page, who: Role, name: string, note: string, opts: { whole?: boolean } = {}) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  await settle(p);
  if (opts.whole) await screenshotWholePage(p, { path: path.join(OUT, file) });
  else await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '').replace(wwwOrigin, '(coach website, www)').replace(siteOrigin, '(coach website)')} | ${NAMES[who]}${who === 'visitor' ? '' : ` (${who})`}: ${note} |`);
  writeReport();
}

async function newPage(
  who: Coach | null,
  opts: { phone?: boolean; scheme?: 'dark' | 'light'; clipboard?: boolean } = {},
): Promise<Page> {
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
const oppCard = (p: Page, name: string) => oppBoard(p).locator('[data-card-id]', { hasText: name }).first();
const boardCard = (p: Page, title: string) => p.getByTestId('pipeline-board').locator('[data-card-id]', { hasText: title }).first();
const field = (p: Page) => p.getByTestId('lead-source-field').first();
const pencil = (p: Page) => p.getByRole('button', { name: 'Change lead source', exact: true });
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));

/** The lead source chips on the cards a board shows, as "name=source". */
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

async function openOppCard(p: Page, name: string) {
  await p.getByRole('button', { name: `Open ${name}`, exact: true }).click({ timeout: 20_000 });
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
}

/** Every visible clickable thing under `root` that doesn't show the hand cursor. */
async function notPointer(p: Page, root: string): Promise<string[]> {
  return p.evaluate((rootSel) => {
    const sel = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="option"]';
    const bad: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      const els = [scope, ...Array.from(scope.querySelectorAll<HTMLElement>(sel))].filter((el) => el.matches(sel));
      for (const el of els as HTMLElement[]) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
        const cursor = getComputedStyle(el).cursor;
        const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        if (cursor !== 'pointer') bad.push(`${el.tagName.toLowerCase()} "${label}": ${cursor}`);
      }
    }
    return bad;
  }, root);
}

/** Every visible control under `root` smaller than a fingertip. */
async function smallTargets(p: Page, root: string): Promise<string[]> {
  return p.evaluate(
    ([min, rootSel]) => {
      const sel = 'button, a[href], select, [role="button"], [role="tab"]';
      const out: string[] = [];
      for (const scope of Array.from(document.querySelectorAll(rootSel as string))) {
        const els = [scope, ...Array.from(scope.querySelectorAll<HTMLElement>(sel))].filter((el) => el.matches(sel));
        for (const el of els as HTMLElement[]) {
          if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 2 || r.height <= 2) continue;
          if (Math.round(r.height) < (min as number) || Math.round(r.width) < (min as number)) {
            const name = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
            out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
      }
      return out;
    },
    [TAP_MIN, root] as const,
  );
}

async function pickRange(p: Page, label: string, days: number) {
  await p.getByRole('tab', { name: label, exact: true }).click();
  await p.waitForURL(new RegExp(`range=${days}`));
}

/** The tile's rows as "source=leads/won". */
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

/**
 * Each visible column heading of the tile against the same column's cell
 * in its first row: the heading must sit over that cell (round 2: the
 * screen-reader-only "Share of leads" heading used to leave the grid and
 * push every heading after it one column to the left).
 */
async function tileHeadings(p: Page) {
  return p.evaluate(() => {
    const tile = document.querySelector('[data-testid="leads-by-source"]')!;
    const heads = Array.from(tile.querySelectorAll<HTMLElement>('[role="columnheader"]'));
    const row = tile.querySelector('[role="row"][data-testid^="leads-by-source-"]')!;
    const cells = Array.from(row.querySelectorAll<HTMLElement>('[role="cell"]'));
    const pairs = heads.map((h, i) => {
      const hr = h.getBoundingClientRect();
      const cr = cells[i]?.getBoundingClientRect();
      return {
        heading: (h.textContent ?? '').trim(),
        shown: getComputedStyle(h).display !== 'none' && hr.width > 0,
        headingX: [Math.round(hr.left), Math.round(hr.right)],
        cellX: cr && cr.width ? [Math.round(cr.left), Math.round(cr.right)] : null,
      };
    });
    const off = pairs.filter((x) => x.shown && x.cellX && (Math.abs(x.headingX[0] - x.cellX[0]) > 2 || Math.abs(x.headingX[1] - x.cellX[1]) > 2));
    return { count: heads.length, cells: cells.length, off, pairs };
  });
}

/**
 * Swaps the tile's words for another language's (the build is English)
 * and lists every heading or source name that no longer fits its box.
 */
async function tileOverflowIn(p: Page, words: { sources: Record<string, string>; tile: Record<string, string> }) {
  return p.evaluate(({ sources, tile }) => {
    const root = document.querySelector<HTMLElement>('[data-testid="leads-by-source"]')!;
    const heads = Array.from(root.querySelectorAll<HTMLElement>('[role="columnheader"]'));
    // The "share" heading keeps its screen-reader-only words inside.
    [tile.source, null, tile.leads, tile.clients, tile.value].forEach((txt, i) => {
      if (txt !== null && heads[i]) heads[i].textContent = txt;
    });
    for (const a of Array.from(root.querySelectorAll<HTMLElement>('[data-testid^="lead-source-tile-link-"]'))) {
      a.textContent = sources[a.dataset.testid!.replace('lead-source-tile-link-', '')] ?? a.textContent;
    }
    const over: string[] = [];
    const els = [...heads, ...Array.from(root.querySelectorAll<HTMLElement>('[data-testid^="lead-source-tile-link-"], [role="cell"]'))];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).display === 'none' || el.querySelector(':scope > .sr-only')) continue;
      if (el.scrollWidth > el.clientWidth + 1) over.push(`"${(el.textContent ?? '').trim()}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    // No word is split across lines ("Recomendació / n"): each word, set on
    // one line in the box's own font, is no wider than the box.
    const split: string[] = [];
    const wordsFit = (host: HTMLElement, text: string) => {
      for (const w of text.split(/\s+/).filter(Boolean)) {
        const s = document.createElement('span');
        s.textContent = w;
        s.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;';
        host.appendChild(s);
        const px = s.getBoundingClientRect().width;
        s.remove();
        if (px > host.clientWidth + 1) split.push(`"${w}" ${Math.ceil(px)}>${host.clientWidth}`);
      }
    };
    const named = els.filter((el) => el.getBoundingClientRect().width && getComputedStyle(el).display !== 'none' && !el.querySelector(':scope > .sr-only') && el.getAttribute('role') !== 'cell');
    for (const el of named) wordsFit(el, el.textContent ?? '');
    // Every source's name in this language, not only the ones with leads.
    const firstLink = root.querySelector<HTMLElement>('[data-testid^="lead-source-tile-link-"]');
    if (firstLink) for (const name of Object.values(sources)) wordsFit(firstLink, name);
    return { over, split, wide: root.scrollWidth - root.clientWidth };
  }, words);
}

const ES_TILE = { sources: es.LeadSource.sources as Record<string, string>, tile: es.LeadSource.tile as Record<string, string> };

const digits = (phone: string) => phone.replace(/\D/g, '');

async function contactBySuffix(suffix: string) {
  const r = await sql.query(
    `SELECT id, name, email, lead_source, lead_source_detail FROM contacts
      WHERE account_id = $1 AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2`,
    [people.owner.accountId, suffix],
  );
  return r.rows[0] as { id: string; name: string; email: string | null; lead_source: string; lead_source_detail: Record<string, unknown> } | undefined;
}

async function dealOf(contactId: string) {
  const r = await sql.query(
    `SELECT d.id, d.lead_source, d.lead_source_detail, p.is_enquiries
       FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
      WHERE d.contact_id = $1 ORDER BY d.created_at DESC LIMIT 1`,
    [contactId],
  );
  return r.rows[0] as { id: string; lead_source: string; lead_source_detail: Record<string, unknown>; is_enquiries: boolean } | undefined;
}

/** A WhatsApp Cloud API message from someone who tapped a click-to-WhatsApp ad, signed like Meta signs it. */
async function adMessage(text: string) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
      contacts: [{ profile: { name: ROHAN.name }, wa_id: ROHAN.wa }],
      messages: [{
        from: ROHAN.wa,
        id: `wamid.${randomUUID()}`,
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text',
        text: { body: text },
        referral: {
          source_url: 'https://fb.me/2ZqE8nXyz',
          source_id: '120211987654321',
          source_type: 'ad',
          headline: AD_HEADLINE,
          body: 'Lose fat, keep muscle. Message us to start.',
          media_type: 'image',
          ctwa_clid: 'ARAkLm-e2e',
        },
      }],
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
 * POST to the form endpoint from Node (another site, the honeypot). Each
 * post comes from its own visitor address (X-Forwarded-For, as the
 * hosting appends it), so the per-visitor limit doesn't mix them up.
 * Round 4: public-looking (benchmark-range) addresses, because private
 * ones now share one bucket per route and this run posts a lot.
 */
let visitorN = 0;
const visitor = () => { visitorN += 1; return `198.18.${1 + Math.floor(visitorN / 250)}.${(visitorN % 250) + 1}`; };
async function postForm(key: string, origin: string, fields: Record<string, string>) {
  return fetch(new URL(`/api/forms/${key}`, app()), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-forwarded-for': visitor() },
    body: new URLSearchParams(fields).toString(),
  });
}

/** A chunked post (no Content-Length): the body is a stream. */
async function postChunked(key: string, origin: string, body: string) {
  return fetch(new URL(`/api/forms/${key}`, app()), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-forwarded-for': visitor() },
    body: Readable.toWeb(Readable.from([Buffer.from(body)])) as unknown as BodyInit,
    duplex: 'half',
  } as RequestInit);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [people.owner.accountId, r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);
  await sql.query(`SELECT ensure_enquiries_pipeline($1)`, [acct]);
  // The WhatsApp number the webhook delivers to (Cloud API).
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [owner, acct, PNID, encrypt('e2e-token-meta-will-refuse')],
  );

  const contact = async (phone: string, name: string, source: string, detail: Record<string, unknown> = {}) =>
    (
      await sql.query(
        `INSERT INTO contacts (user_id, account_id, phone, name, lead_source, lead_source_detail) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
        [owner, acct, phone, name, source, JSON.stringify(detail)],
      )
    ).rows[0].id as string;
  const chat = async (contactId: string, agent: string | null, text: string) => {
    const id = (
      await sql.query(
        `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
        [owner, acct, contactId, agent],
      )
    ).rows[0].id as string;
    await sql.query(
      `INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`,
      [id, text],
    );
    return id;
  };
  // Cards made the way the webhook makes them (no person behind them).
  const enquiry = async (contactId: string, chatId: string, source?: string, detail?: Record<string, unknown>) =>
    (
      await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3,$4,$5::jsonb) AS id`, [
        acct,
        contactId,
        chatId,
        source ?? null,
        detail ? JSON.stringify(detail) : null,
      ])
    ).rows[0].id as string;

  priyaContact = await contact('+919811600001', 'Priya Kapoor', 'whatsapp');
  priyaChat = await chat(priyaContact, people.agent.id, 'Hi, do you do online coaching?');
  priyaDeal = await enquiry(priyaContact, priyaChat);
  const nehaAd = { ad_id: '120210555', ad_name: NEHA_AD, ad_type: 'ad', ad_url: 'https://fb.me/diwali21' };
  const neha = await contact('+919811600002', 'Neha Gupta', 'meta_ad', nehaAd);
  await enquiry(neha, await chat(neha, null, 'Saw your Diwali challenge ad'), 'meta_ad', nehaAd);
  kabir = await contact('+919811600003', 'Kabir Mehta', 'manual');
  const dev = await contact('+919811600004', 'Dev Malhotra', 'referral', { note: 'Gym friend of Kabir' });
  const devDeal = await enquiry(dev, await chat(dev, null, 'Kabir told me about you'), 'referral', { note: 'Gym friend of Kabir' });
  // Dev's card opened 20 days ago: in "30 days", not in "7 days".
  await sql.query(`UPDATE deals SET created_at = now() - interval '20 days' WHERE id = $1`, [devDeal]);

  // A second board, cards added by the owner by hand: each takes its contact's source.
  renewalsId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Coaching renewals', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  for (const [i, name] of RENEWALS.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [renewalsId, name, i]);
  }
  const due = (await sql.query(`SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND name = 'Due soon'`, [renewalsId])).rows[0].id as string;
  const sana = await contact('+919811600005', 'Sana Iqbal', 'import');
  const arjun = await contact('+919811600006', 'Arjun Nair', 'manual');
  await sql.query('BEGIN');
  await sql.query(`SELECT set_config('app.user_id', $1, true)`, [owner]);
  for (const [c, title, value] of [
    [sana, 'Sana 12-week renewal', 11999],
    [arjun, 'Arjun 6-month renewal', 24999],
  ] as const) {
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'open','INR')`,
      [owner, acct, c, renewalsId, due, title, value],
    );
  }
  await sql.query('COMMIT');

  // The coach's own website, on another origin: it serves the page with
  // whatever form code the test pastes in (set after Settings shows it).
  site = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fit with Asha</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:32px auto;padding:0 16px;color:#111}
.pushup-form{display:grid;gap:10px}.pushup-form input,.pushup-form textarea{padding:10px;border:1px solid #bbb;border-radius:8px;font:inherit}
.pushup-form button{padding:12px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer}</style></head>
<body><h1>12-week online coaching</h1><p>Tell us about you and we'll message you on WhatsApp.</p>
${snippet}
</body></html>`);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  // Round 3: the coach's site has a name, so www.<name> can be tried
  // too; Chromium is told both names are this machine.
  const sitePort = (site.address() as AddressInfo).port;
  siteOrigin = `http://coach-asha.test:${sitePort}`;
  wwwOrigin = `http://www.coach-asha.test:${sitePort}`;

  browser = await chromium.launch({ args: ['--host-resolver-rules=MAP coach-asha.test 127.0.0.1, MAP www.coach-asha.test 127.0.0.1'] });
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await new Promise((r) => site?.close(r));
  await sql.end();
});

describe('owner on a laptop (dark)', () => {
  it('Opportunity board: each card shows its lead source chip', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await expect
      .poll(() => chipsOn(p, 'opportunity-board'), { timeout: 15_000 })
      .toEqual(['Dev Malhotra=referral', 'Neha Gupta=meta_ad', 'Priya Kapoor=whatsapp']);
    const priyaChip = oppCard(p, 'Priya Kapoor').locator('[data-lead-source]');
    await expect(priyaChip.innerText()).resolves.toBe('WhatsApp');
    await expect(oppCard(p, 'Neha Gupta').locator('[data-lead-source]').getAttribute('title')).resolves.toBe(`Lead source: Meta ad · ${NEHA_AD}`);
    await snap(p, 'owner', 'opportunity-chips', 'Opportunity board: WhatsApp, Meta ad and Referral chips on the cards');
    const bad = await notPointer(p, '[data-testid="lead-source-filter"]');
    expect(bad, 'the filter shows the hand cursor').toEqual([]);
    check('Opportunity board, owner: Priya Kapoor shows "WhatsApp", Neha Gupta "Meta ad" (tooltip names the ad), Dev Malhotra "Referral"');
    await p.context().close();
  });

  it('Opportunity board: the lead source filter narrows the cards, keeps ?source= and says when none match', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await settle(p);
    await pickFilter(p, 'Meta ad');
    await p.waitForURL((u) => u.searchParams.get('source') === 'meta_ad', { timeout: 10_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 10_000 }).toEqual(['Neha Gupta=meta_ad']);
    await expect(p.getByTestId('lead-source-filter').innerText()).resolves.toContain('Lead source: Meta ad');
    await snap(p, 'owner', 'opportunity-filter-meta-ad', 'Opportunity board filtered to Meta ad: only Neha Gupta');
    await pickFilter(p, 'Website');
    await p.getByTestId('lead-source-filter-empty').waitFor({ timeout: 10_000 });
    await expect(p.getByTestId('lead-source-filter-empty').innerText()).resolves.toContain('No cards from Website here.');
    await snap(p, 'owner', 'opportunity-filter-empty', 'Filtered to Website before any website lead: "No cards from Website here." with Show all sources');
    await p.getByTestId('lead-source-filter-empty').getByRole('button', { name: 'Show all sources' }).click();
    await p.waitForURL((u) => !u.searchParams.has('source'), { timeout: 10_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 10_000 }).toHaveLength(3);
    check('Opportunity board filter: "Meta ad" leaves only Neha Gupta and puts ?source=meta_ad in the address; "Website" (none yet) shows "No cards from Website here." and Show all sources brings back all three');
    await p.context().close();
  });

  it("changes Priya's card from WhatsApp to Referral by hand; the card's Activity shows it under Edits", async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await openOppCard(p, 'Priya Kapoor');
    const sheet = p.getByTestId('enquiry-detail');
    await expect(sheet.getByTestId('lead-source-field').innerText()).resolves.toContain('WhatsApp');
    await sheet.getByRole('button', { name: 'Change lead source', exact: true }).click();
    const editor = p.getByTestId('lead-source-editor');
    await editor.waitFor({ timeout: 10_000 });
    await editor.getByRole('combobox', { name: 'Source' }).click();
    await p.getByRole('option', { name: 'Referral', exact: true }).click();
    await editor.getByPlaceholder('Search contacts').fill('Kabir');
    await editor.getByRole('option', { name: /Kabir Mehta/ }).click({ timeout: 10_000 });
    await editor.getByPlaceholder('Where did they hear about you?').fill(REFERRAL_NOTE);
    await snap(p, 'owner', 'edit-referral', 'Change lead source: Referral, referred by Kabir Mehta, with a note');
    expect(await notPointer(p, '[data-testid="lead-source-editor"]'), 'editor controls show the hand cursor').toEqual([]);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(async () => (await sql.query(`SELECT lead_source, lead_source_detail FROM deals WHERE id = $1`, [priyaDeal])).rows[0], { timeout: 15_000 })
      .toEqual({ lead_source: 'referral', lead_source_detail: { note: REFERRAL_NOTE, referred_by_contact_id: kabir } });
    await expect.poll(() => sheet.getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toMatch(new RegExp(`Referral[\\s\\S]*Referred by Kabir Mehta · ${REFERRAL_NOTE}`));
    // Her contact keeps where she first came from.
    expect((await sql.query(`SELECT lead_source FROM contacts WHERE id = $1`, [priyaContact])).rows[0].lead_source).toBe('whatsapp');
    await snap(p, 'owner', 'edit-saved', 'Saved: the card reads Referral, "Referred by Kabir Mehta · Met at the Bandra gym"');

    await p.getByTestId('enquiry-tab-activity').click();
    await activityLines(p).first().waitFor({ timeout: 15_000 });
    const texts = await lineTexts(p);
    notes.push(`Priya's card Activity after the edit: ${texts.join(' | ')}`);
    const i = texts.findIndex((t) => /^Asha Owner .*changed the lead source from WhatsApp to Referral$/.test(t));
    expect(i, `an edit line in ${JSON.stringify(texts)}`).toBeGreaterThanOrEqual(0);
    expect(texts.some((t) => /created the card from a WhatsApp message$/.test(t)), 'the created line').toBe(true);
    await p.getByTestId('card-activity-filter-edit').click();
    await expect
      .poll(() => lineTexts(p), { timeout: 10_000 })
      .toEqual(expect.arrayContaining([expect.stringMatching(/changed the lead source from WhatsApp to Referral$/)]));
    await snap(p, 'owner', 'edit-activity', 'Activity, Edits: "Asha Owner changed the lead source from WhatsApp to Referral"');
    check(`Owner changed Priya Kapoor's card from WhatsApp to Referral (referred by Kabir Mehta, note "${REFERRAL_NOTE}"): saved on the card (her contact stays WhatsApp); the card shows "Referred by Kabir Mehta · ${REFERRAL_NOTE}"; Activity reads "${texts[i]}" and keeps it under the Edits chip`);
    await p.context().close();
  });

  it('custom board: the cards carry their contact\'s source, and the filter works there too', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await boardCard(p, 'Sana 12-week renewal').waitFor({ timeout: 20_000 });
    await expect
      .poll(async () => (await chipsOn(p, 'pipeline-board')).map((s) => s.split('=')[1]).sort(), { timeout: 15_000 })
      .toEqual(['import', 'manual']);
    await expect(boardCard(p, 'Sana 12-week renewal').locator('[data-lead-source]').innerText()).resolves.toBe('Imported');
    await expect(boardCard(p, 'Arjun 6-month renewal').locator('[data-lead-source]').innerText()).resolves.toBe('Added by hand');
    await snap(p, 'owner', 'custom-board-chips', 'Coaching renewals: Imported and Added by hand chips');
    await pickFilter(p, 'Imported');
    await p.waitForURL((u) => u.searchParams.get('source') === 'import' && u.searchParams.get('board') === renewalsId, { timeout: 10_000 });
    await expect.poll(() => p.getByTestId('pipeline-board').locator('[data-card-id]').count(), { timeout: 10_000 }).toBe(1);
    await expect(boardCard(p, 'Sana 12-week renewal').isVisible()).resolves.toBe(true);
    await snap(p, 'owner', 'custom-board-filter', 'Coaching renewals filtered to Imported: only Sana\'s card');
    // Opening the card: its form shows the source too.
    await boardCard(p, 'Sana 12-week renewal').locator('button').first().click();
    await expect.poll(() => field(p).innerText(), { timeout: 15_000 }).toContain('Imported');
    await snap(p, 'owner', 'custom-board-card-form', 'Sana\'s card form: Lead source Imported with the change button');
    check('Coaching renewals (custom board): Sana\'s card "Imported", Arjun\'s "Added by hand" (taken from the contact); the filter to Imported keeps ?board= and ?source= and shows only Sana\'s card; the card form shows the source');
    await p.context().close();
  });

  it('Contacts: chips in the list, the filter, and the contact panel', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts`);
    const table = p.locator('main table tbody');
    await table.getByText('Neha Gupta').waitFor({ timeout: 20_000 });
    const rowChip = (name: string) => table.locator('tr', { hasText: name }).locator('[data-lead-source]');
    await expect(rowChip('Neha Gupta').innerText()).resolves.toBe('Meta ad');
    await expect(rowChip('Priya Kapoor').innerText()).resolves.toBe('WhatsApp');
    await expect(rowChip('Kabir Mehta').innerText()).resolves.toBe('Added by hand');
    await snap(p, 'owner', 'contacts-chips', 'Contacts: each row shows its lead source');
    await pickFilter(p, 'Meta ad');
    await expect
      .poll(() => table.locator('tr').evaluateAll((rows) => rows.map((r) => r.querySelector('[data-lead-source]')?.getAttribute('data-lead-source') ?? 'none')), { timeout: 15_000 })
      .toEqual(['meta_ad']);
    await snap(p, 'owner', 'contacts-filter', 'Contacts filtered to Meta ad: only Neha Gupta');
    await table.getByText('Neha Gupta').first().click();
    const detail = p.locator('[data-slot="sheet-content"]').last();
    await expect.poll(() => detail.getByTestId('lead-source-field').innerText(), { timeout: 15_000 }).toMatch(new RegExp(`Meta ad[\\s\\S]*Ad: ${NEHA_AD}`));
    await expect(detail.getByRole('button', { name: 'Change lead source' }).isVisible()).resolves.toBe(true);
    await snap(p, 'owner', 'contacts-panel', `Neha Gupta's contact: Lead source Meta ad, "Ad: ${NEHA_AD}", change button`);
    check(`Contacts: rows show Meta ad / WhatsApp / Added by hand; the filter to Meta ad leaves only Neha Gupta; her contact shows "Ad: ${NEHA_AD}" and a change button for the owner`);
    await p.context().close();
  });

  it('Inbox: the contact panel beside the chat shows the first source', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/inbox?c=${priyaChat}`);
    const panelField = p.getByTestId('lead-source-field').first();
    await panelField.waitFor({ timeout: 20_000 });
    await expect(panelField.innerText()).resolves.toContain('WhatsApp');
    await snap(p, 'owner', 'inbox-panel', 'Inbox: Priya Kapoor\'s contact panel, Lead source WhatsApp (her first source; the card is Referral)');
    check('Inbox contact panel (laptop): Priya Kapoor shows WhatsApp, her contact\'s first source, while her card reads Referral');
    await p.context().close();
  });

  it('Settings: the website form code, copy, allowed site; a visitor sends it from the coach\'s site', async () => {
    const p = await newPage(people.owner, { clipboard: true });
    await p.goto(`${app()}/settings?tab=deals`);
    const card = p.getByTestId('website-form-card');
    await card.waitFor({ timeout: 20_000 });
    const pre = p.getByTestId('website-form-snippet');
    await expect.poll(async () => (await pre.textContent()) ?? '', { timeout: 15_000 }).toMatch(/\/api\/forms\/wf_[0-9a-f]{32}/);
    snippet = (await pre.textContent()) ?? '';
    const key = (await sql.query(`SELECT form_key FROM website_forms WHERE account_id = $1`, [people.owner.accountId])).rows[0].form_key as string;
    expect(snippet).toContain(`${app()}/api/forms/${key}`);
    await expect(p.getByTestId('website-form-country-code').inputValue()).resolves.toBe('91');
    await card.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'settings-website-form', 'Settings › Deals & currency: Website form code, Copy code, allowed websites, country code 91', { whole: true });
    expect(await notPointer(p, '[data-testid="website-form-card"]'), 'website form buttons show the hand cursor').toEqual([]);

    await p.getByTestId('website-form-copy').click();
    await expect.poll(() => p.evaluate(() => navigator.clipboard.readText()), { timeout: 10_000 }).toBe(snippet);
    await expect(p.getByTestId('website-form-copy').innerText()).resolves.toContain('Copied');

    // Round 2: with no website listed the form is off, and Settings says so.
    const off = p.getByTestId('website-form-off');
    await expect(off.innerText()).resolves.toContain('The form is off until you add your website below');
    await off.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'settings-form-off', 'No website listed yet: "The form is off until you add your website below"');
    const early = await postForm(key, siteOrigin, { name: 'Too Early', phone: '9811600013' });
    const earlyAt = Date.now();
    expect(early.status, 'an empty list accepts no site').toBe(403);
    expect(early.headers.get('access-control-allow-origin')).toBeNull();
    const earlyNoOrigin = await fetch(new URL(`/api/forms/${key}`, app()), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '10.77.2.1' },
      body: new URLSearchParams({ name: 'No Origin Early', phone: '9811600014' }).toString(),
    });
    expect(earlyNoOrigin.status, 'nor a post with no Origin').toBe(403);
    expect(await contactBySuffix('9811600013')).toBeUndefined();
    expect(await contactBySuffix('9811600014')).toBeUndefined();
    check('Website form with no website listed: Settings shows "The form is off until you add your website below…"; a post from any site, or with no Origin, gets 403 and makes no contact');

    // Round 3: the refused post is noted for Settings (once per 10
    // minutes per form), which offers to add that site in one click.
    await expect
      .poll(async () => (await sql.query(`SELECT refused_origin, refused_count FROM website_forms WHERE account_id = $1`, [people.owner.accountId])).rows[0], { timeout: 15_000 })
      .toEqual({ refused_origin: siteOrigin, refused_count: 1 });
    await p.reload();
    const refusedNotice = p.getByTestId('website-form-refused');
    await refusedNotice.waitFor({ timeout: 20_000 });
    await expect(refusedNotice.innerText()).resolves.toContain(`Posts from ${siteOrigin} were refused (1 post)`);
    await expect(p.getByTestId('website-form-builder-help').innerText()).resolves.toContain('site builder');
    expect(await notPointer(p, '[data-testid="website-form-refused"]'), 'Add it and Dismiss show the hand cursor').toEqual([]);
    await refusedNotice.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'settings-refused-notice', `Round 3: "Posts from ${siteOrigin} were refused (1 post)" with Add it and Dismiss; the site-builder help line`);
    await p.getByTestId('website-form-refused-add').click();
    await expect
      .poll(async () => (await sql.query(`SELECT allowed_origins, refused_origin FROM website_forms WHERE account_id = $1`, [people.owner.accountId])).rows[0], { timeout: 15_000 })
      .toEqual({ allowed_origins: [siteOrigin], refused_origin: null });
    await expect.poll(() => refusedNotice.count(), { timeout: 10_000 }).toBe(0);
    await expect.poll(() => p.getByTestId('website-form-off').count(), { timeout: 10_000 }).toBe(0);
    await expect(p.getByTestId('website-form-origins').inputValue()).resolves.toContain(siteOrigin);
    await p.getByText(`${siteOrigin} added. Its forms are accepted within a minute.`).first().waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'settings-origin-saved', 'Add it: the refused site is now the allowed website; the notice and "form is off" are gone');
    check(`Settings › Deals & currency: the website form code posts to ${app()}/api/forms/<the account's key>; Copy code puts exactly that code on the clipboard; the country code starts at 91 (rupees). Round 3: the post refused while no site was listed shows in Settings as "Posts from ${siteOrigin} were refused (1 post)" (saved on website_forms as refused_origin/refused_count), with a help line for site builders; Add it saves the allowed list as [${siteOrigin}] in one click and clears the notice`);
    await p.context().close();

    // Another site, and a bot filling the hidden field, get nothing.
    const refused = await postForm(key, 'http://elsewhere.test', { name: 'Elsewhere', phone: '9811600011' });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
    // A copy of the settings under 5 s old answers without a read, so the
    // site just added counts from 5 s after the early refusal.
    await new Promise((r) => setTimeout(r, Math.max(0, earlyAt + 5_500 - Date.now())));
    const bot = await postForm(key, siteOrigin, { name: 'Bot', phone: '9811600012', [HONEYPOT_FIELD]: 'https://spam.example' });
    expect(bot.status).toBe(200);
    expect(await contactBySuffix('9811600011')).toBeUndefined();
    expect(await contactBySuffix('9811600012')).toBeUndefined();
    check('Form endpoint: a post from a site not on the list gets 403 with no CORS header; a post with the hidden honeypot field filled gets a quiet 200; neither makes a contact');

    // Round 2: the 16 KB cap holds while the body is read, so a chunked
    // post (no Content-Length) can't get past it; a small chunked post
    // from the coach's site still works.
    const bigChunked = await postChunked(key, siteOrigin, new URLSearchParams({ name: 'Chunked Big', phone: '9811600015', message: 'y'.repeat(200_000) }).toString());
    expect(bigChunked.status, 'a chunked 200 KB post is refused').toBe(413);
    expect(await contactBySuffix('9811600015')).toBeUndefined();
    const smallChunked = await postChunked(key, siteOrigin, new URLSearchParams({ name: 'Chunked Small', phone: '9811600016' }).toString());
    expect(smallChunked.status, 'a small chunked post works').toBe(200);
    await expect.poll(async () => (await contactBySuffix('9811600016'))?.lead_source, { timeout: 15_000 }).toBe('website');
    notes.push(`Chunked posts with no Content-Length: 200 KB -> HTTP ${bigChunked.status}; a small one -> HTTP ${smallChunked.status}`);
    // Out of the way again, so the board, Contacts and the tile below count only the visitor.
    const small = (await contactBySuffix('9811600016'))!;
    await sql.query(`DELETE FROM deals WHERE contact_id = $1`, [small.id]);
    await sql.query(`DELETE FROM contacts WHERE id = $1`, [small.id]);
    check('Form endpoint: a chunked 200 KB post with no Content-Length gets 413 and makes no contact (the 16 KB cap counts the bytes as they arrive); a small chunked post from the coach\'s site is saved as Website');

    // The visitor on the coach's website, arriving from an Instagram ad
    // link. Round 3: at www. in front of the listed name, the same site.
    // Round 4 (L-7): past five website-lead notices an hour, one summary
    // stands in for the rest; this checks a plain notice, so start the
    // hour's count afresh (the summary has its own check in r3-qa).
    await sql.query(`UPDATE website_forms SET notice_count = 0 WHERE account_id = $1`, [people.owner.accountId]);
    const v = await newPage(null, { scheme: 'light' });
    const landing = `${wwwOrigin}/coaching?${new URLSearchParams(UTM).toString()}`;
    await v.goto(landing);
    await v.getByPlaceholder('Your name').fill(VISITOR.name);
    await v.getByPlaceholder('WhatsApp number').fill(VISITOR.phone);
    await v.getByPlaceholder('Email').fill(VISITOR.email);
    await v.getByPlaceholder('Message').fill(VISITOR.message);
    await snap(v, 'visitor', 'coach-site-form', 'The coach\'s own website with the pasted form, filled in (arrived with utm tags)');
    await v.getByRole('button', { name: 'Send' }).click();
    await v.getByText("Thanks! We'll message you on WhatsApp soon.").waitFor({ timeout: 15_000 });
    await snap(v, 'visitor', 'coach-site-sent', 'Sent: "Thanks! We\'ll message you on WhatsApp soon."');
    await v.context().close();

    await expect.poll(() => contactBySuffix(digits('91' + VISITOR.phone)), { timeout: 15_000 }).toBeTruthy();
    const c = (await contactBySuffix(digits('91' + VISITOR.phone)))!;
    expect(c).toMatchObject({ name: VISITOR.name, email: VISITOR.email, lead_source: 'website' });
    // The page address is kept without its query (the utm tags are kept on their own).
    expect(c.lead_source_detail).toMatchObject({ ...UTM, page_url: `${wwwOrigin}/coaching` });
    const d = await dealOf(c.id);
    expect(d).toMatchObject({ lead_source: 'website', is_enquiries: true });
    expect(d!.lead_source_detail).toMatchObject({ ...UTM, page_url: `${wwwOrigin}/coaching` });
    const note = (await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1`, [c.id])).rows.map((r) => r.note_text as string);
    expect(note.join('\n')).toContain(VISITOR.message);
    // Round 2: the owner is told, like for a new WhatsApp lead; the agent and the viewer aren't.
    await expect
      .poll(async () => (await sql.query(`SELECT user_id, title, body FROM notifications WHERE account_id = $1 AND type = 'website_lead' AND contact_id = $2`, [people.owner.accountId, c.id])).rows, { timeout: 15_000 })
      .toEqual([{ user_id: people.owner.id, title: VISITOR.name, body: VISITOR.message }]);
    check(`A visitor sent the form from the coach's site (${landing}): contact ${VISITOR.name} (+91 98116 00009, ${VISITOR.email}) with lead source Website and detail utm_source=instagram, utm_medium=paid, utm_campaign=new-year-12wk and the page address; an Opportunity card with source Website and the same detail; the message kept as a note`);

    // Round 3 (H1): the same person sending the form again, while their
    // card is open, is news to nobody: each message is kept as a note on
    // them, and no one's phone buzzes (a known number typed by anyone
    // used to notify every owner and admin each time).
    const notesBefore = (await sql.query(`SELECT count(*)::int n FROM contact_notes WHERE contact_id = $1`, [c.id])).rows[0].n as number;
    const again = [];
    for (const message of ['Also, do you do weekends?', 'And is there a trial week?']) {
      again.push((await postForm(key, wwwOrigin, { name: 'Someone Else', phone: VISITOR.phone, message })).status);
    }
    expect(again, 'a known person\'s repeat posts are taken').toEqual([200, 200]);
    await expect
      .poll(async () => (await sql.query(`SELECT count(*)::int n FROM contact_notes WHERE contact_id = $1`, [c.id])).rows[0].n, { timeout: 15_000 })
      .toBe(notesBefore + 2);
    await new Promise((r) => setTimeout(r, 1500));
    const toldNow = (await sql.query(`SELECT count(*)::int n FROM notifications WHERE account_id = $1 AND type = 'website_lead' AND contact_id = $2`, [people.owner.accountId, c.id])).rows[0].n;
    expect(toldNow, 'repeat posts from a known person notify nobody').toBe(1);
    expect((await sql.query(`SELECT count(*)::int n FROM deals WHERE contact_id = $1`, [c.id])).rows[0].n, 'no second card').toBe(1);
    expect((await contactBySuffix(digits('91' + VISITOR.phone)))!.name, 'the name typed by someone else changes nothing').toBe(VISITOR.name);
    check(`Round 3: ${VISITOR.name} sent the form twice more (new messages, another name typed) while their card is open: both 200, both messages kept as notes on the contact, the name unchanged, still one card and still the one notification from the first post`);

    // Round 3 (T3): a mistyped number says what to fix.
    const typo = await newPage(null, { scheme: 'light' });
    await typo.goto(`${wwwOrigin}/coaching`);
    await typo.getByPlaceholder('Your name').fill('Typo Visitor');
    await typo.getByPlaceholder('WhatsApp number').fill('98-11');
    await typo.getByRole('button', { name: 'Send' }).click();
    await typo.getByText('Please check your WhatsApp number.').waitFor({ timeout: 15_000 });
    await snap(typo, 'visitor', 'coach-site-bad-number', 'Round 3: a mistyped number ("98-11") shows "Please check your WhatsApp number."');
    await typo.context().close();
    check('Round 3: on the coach\'s site, a mistyped WhatsApp number ("98-11") shows "Please check your WhatsApp number." (the 400 answer names the field), not "Something went wrong"');

    // On the board.
    const o = await newPage(people.owner);
    await o.goto(`${app()}/boards?source=website`);
    await oppCard(o, VISITOR.name).waitFor({ timeout: 20_000 });
    await expect.poll(() => chipsOn(o, 'opportunity-board'), { timeout: 10_000 }).toEqual([`${VISITOR.name}=website`]);
    await openOppCard(o, VISITOR.name);
    const host = wwwOrigin.replace(/^https?:\/\//, '');
    await expect.poll(() => o.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toMatch(new RegExp(`Website[\\s\\S]*${host.replace(/\./g, '\\.')}/coaching · new-year-12wk`));
    await o.getByTestId('enquiry-tab-activity').click();
    await activityLines(o).first().waitFor({ timeout: 15_000 });
    expect((await lineTexts(o)).join(' | ')).toMatch(/created the card from the website form/);
    await snap(o, 'owner', 'website-card', `Opportunity, filtered to Website: ${VISITOR.name}'s card, "${host}/coaching · new-year-12wk"`);
    check(`Opportunity board filtered to Website shows ${VISITOR.name}'s card with the Website chip; its sheet shows "${host}/coaching · new-year-12wk" and its Activity starts "created the card from the website form"`);
    await o.context().close();
  });

  it('WhatsApp: a message from a click-to-WhatsApp ad gives a Meta ad contact and card with the headline', async () => {
    expect(await adMessage('Hi! I saw your New Year ad')).toBe(200);
    await expect.poll(async () => (await contactBySuffix(ROHAN.wa))?.lead_source, { timeout: 20_000 }).toBe('meta_ad');
    const c = (await contactBySuffix(ROHAN.wa))!;
    expect(c.lead_source_detail).toMatchObject({ ad_id: '120211987654321', ad_name: AD_HEADLINE, ad_type: 'ad', ad_url: 'https://fb.me/2ZqE8nXyz' });
    await expect.poll(async () => (await dealOf(c.id))?.lead_source, { timeout: 15_000 }).toBe('meta_ad');
    expect((await dealOf(c.id))!.lead_source_detail).toMatchObject({ ad_name: AD_HEADLINE });

    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await oppCard(p, ROHAN.name).waitFor({ timeout: 20_000 });
    await expect(oppCard(p, ROHAN.name).locator('[data-lead-source]').innerText()).resolves.toBe('Meta ad');
    await openOppCard(p, ROHAN.name);
    await expect.poll(() => p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText(), { timeout: 10_000 }).toMatch(new RegExp(`Meta ad[\\s\\S]*Ad: ${AD_HEADLINE}`));
    await snap(p, 'owner', 'meta-ad-card', `${ROHAN.name}'s card from the webhook: Meta ad, "Ad: ${AD_HEADLINE}"`);
    await p.getByTestId('enquiry-tab-activity').click();
    await activityLines(p).first().waitFor({ timeout: 15_000 });
    const texts = await lineTexts(p);
    expect(texts.join(' | ')).toMatch(/created the card from a Meta ad/);
    check(`Signed WhatsApp Cloud API webhook message with an ad referral (headline "${AD_HEADLINE}") from ${ROHAN.name}: contact and Opportunity card with lead source Meta ad and the ad's id, headline, link and kind; the sheet shows "Ad: ${AD_HEADLINE}"; Activity: ${texts.join(' / ')}`);
    await p.context().close();
  });

  it('Dashboard: "Leads by source" follows the period switch and opens the board filtered', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=7`);
    const tile = p.getByTestId('leads-by-source');
    await tile.waitFor({ timeout: 20_000 });
    // Leads opened in the period: Neha and Rohan (Meta ad), Priya (now
    // Referral, by the hand edit), Meera (Website). Dev's card is 20 days old.
    await expect.poll(() => tileRows(p), { timeout: 15_000 }).toEqual(['meta_ad=2/0', 'referral=1/0', 'website=1/0']);
    await expect(tile.innerText()).resolves.toContain('Leads by source');
    // Round 2: every heading sits over its own column (laptop: five).
    const heads = await tileHeadings(p);
    notes.push(`Tile headings against the first row (laptop): ${JSON.stringify(heads.pairs)}`);
    expect(heads.count).toBe(5);
    expect(heads.cells).toBe(5);
    expect(heads.off, 'each heading over its own column').toEqual([]);
    // Round 3: the note says truthfully why the board can show other cards.
    await expect(p.getByTestId('lead-source-tile-note').innerText()).resolves.toContain("The board shows a source's open cards and those closed in the last 30 days, whenever they came in.");
    await expect(p.getByTestId('lead-source-tile-link-meta_ad').getAttribute('href')).resolves.toBe('/boards?source=meta_ad');
    await tile.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'dashboard-7-days', 'Dashboard, 7 days: Leads by source, Meta ad 2, Referral 1, Website 1; Leads / Became clients / Value won over their own columns');
    const seven = await tileRows(p);
    await pickRange(p, '30 days', 30);
    await expect.poll(() => tileRows(p), { timeout: 15_000 }).toEqual(['meta_ad=2/0', 'referral=2/0', 'website=1/0']);
    await tile.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'dashboard-30-days', 'Dashboard, 30 days: Referral 2 (Dev\'s card from 20 days ago joins)');
    const thirty = await tileRows(p);
    await pickRange(p, 'Today', 1);
    await expect.poll(() => tileRows(p), { timeout: 15_000 }).toEqual(['meta_ad=2/0', 'referral=1/0', 'website=1/0']);
    expect(await notPointer(p, '[data-testid="leads-by-source"]'), 'tile rows show the hand cursor').toEqual([]);
    // Round 3 (tester T2): the row opens the board from anywhere on it,
    // here its Leads number, not only from the source name.
    const leadsCell = p.getByTestId('leads-by-source-meta_ad').locator('[role="cell"]').nth(2);
    const cursorThere = await leadsCell.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return under ? getComputedStyle(under).cursor : 'none';
    });
    expect(cursorThere, 'the hand cursor over the Leads number').toBe('pointer');
    // At the spot itself (the name's link stretches over the row, so
    // Playwright's own click would wait for the cell to be uncovered).
    const box = (await leadsCell.boundingBox())!;
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('source') === 'meta_ad', { timeout: 15_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 15_000 }).toEqual([`Neha Gupta=meta_ad`, `${ROHAN.name}=meta_ad`].sort());
    await snap(p, 'owner', 'dashboard-to-board', 'Tapping Meta ad on the tile: the Opportunity board filtered to Meta ad');
    check(`Dashboard "Leads by source" (owner): 7 days ${seven.join(', ')}; 30 days ${thirty.join(', ')} (the 20-day-old referral joins); Today as 7 days; clicking the Meta ad row's Leads number (hand cursor there; round 3) opens /boards?source=meta_ad with Neha Gupta and ${ROHAN.name}; the headings Source / Leads / Became clients / Value won each sit over their own column (measured, 2px)`);
    await p.context().close();
  });

  it('Contacts: ?source= in the address opens the list filtered, survives a reload, and follows the filter', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts?source=meta_ad`);
    const filter = p.getByTestId('lead-source-filter').first();
    await expect.poll(() => filter.innerText(), { timeout: 20_000 }).toContain('Meta ad');
    const names = () =>
      p.locator('main table tbody tr').evaluateAll((rows) =>
        rows.map((r) => (r.querySelector('td:nth-child(2)')?.textContent ?? r.textContent ?? '').trim()).filter(Boolean),
      );
    const onlyMeta = async () => {
      const chips = await p.locator('main table tbody [data-lead-source]').evaluateAll((els) => els.map((e) => e.getAttribute('data-lead-source')));
      return chips.length > 0 && chips.every((c) => c === 'meta_ad') ? chips.length : -chips.length;
    };
    await expect.poll(onlyMeta, { timeout: 15_000 }).toBe(2);
    await expect(p.locator('main table tbody').innerText()).resolves.toContain('Neha Gupta');
    await expect(p.locator('main table tbody').innerText()).resolves.toContain(ROHAN.name);
    await snap(p, 'owner', 'contacts-source-from-url', 'Contacts opened at /contacts?source=meta_ad: the filter reads Meta ad, only Neha and Rohan');
    await p.reload();
    await expect.poll(() => p.getByTestId('lead-source-filter').first().innerText(), { timeout: 20_000 }).toContain('Meta ad');
    await expect.poll(onlyMeta, { timeout: 15_000 }).toBe(2);
    await pickFilter(p, 'Website');
    await p.waitForURL((u) => u.searchParams.get('source') === 'website', { timeout: 10_000 });
    await expect.poll(() => p.locator('main table tbody').innerText(), { timeout: 15_000 }).toContain(VISITOR.name);
    await pickFilter(p, 'All');
    await p.waitForURL((u) => !u.searchParams.has('source'), { timeout: 10_000 });
    notes.push(`Contacts rows with ?source=meta_ad: ${(await names()).length} before All`);
    check(`Contacts: /contacts?source=meta_ad opens with the filter on "Meta ad" and lists only Neha Gupta and ${ROHAN.name}; a reload keeps it; picking Website puts ?source=website in the address; All takes it out`);
    await p.context().close();
  });

  it('an account with no Opportunity board: the tile counts new contacts and opens Contacts filtered', async () => {
    const solo = await createCoach(NAMES.solo);
    expect((await sql.query(`SELECT count(*)::int AS n FROM pipelines WHERE account_id = $1 AND is_enquiries`, [solo.accountId])).rows[0].n).toBe(0);
    for (const [phone, name, source] of [
      ['+919811600101', 'Solo Hand One', 'manual'],
      ['+919811600102', 'Solo Hand Two', 'manual'],
      ['+919811600103', 'Solo Imported', 'import'],
    ] as const) {
      const id = (
        await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [solo.id, solo.accountId, phone, name, source])
      ).rows[0].id as string;
      // One chat, so the Dashboard is past its setup checklist (which
      // stands in for the tiles until the first conversation).
      if (name === 'Solo Hand One') {
        await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now())`, [solo.id, solo.accountId, id]);
      }
    }
    const p = await newPage(solo);
    await p.goto(`${app()}/dashboard?range=7`);
    await p.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
    await expect.poll(() => tileRows(p), { timeout: 15_000 }).toEqual(['manual=2/0', 'import=1/0']);
    await expect(p.getByTestId('lead-source-tile-note').innerText()).resolves.toContain('Contacts shows everyone from a source');
    expect((await tileHeadings(p)).off).toEqual([]);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'solo', 'solo-dashboard-contacts', 'An account with no Opportunity board: Leads by source counts new contacts (Added by hand 2, Imported 1)');
    await p.getByTestId('leads-by-source-manual').click();
    await p.waitForURL((u) => u.pathname === '/contacts' && u.searchParams.get('source') === 'manual', { timeout: 15_000 });
    await expect.poll(() => p.getByTestId('lead-source-filter').first().innerText(), { timeout: 20_000 }).toContain('Added by hand');
    await expect
      .poll(async () => (await p.locator('main table tbody').innerText()).includes('Solo Hand One') && !(await p.locator('main table tbody').innerText()).includes('Solo Imported'), { timeout: 15_000 })
      .toBe(true);
    await snap(p, 'solo', 'solo-contacts-filtered', 'Tapping Added by hand: Contacts opens with the filter set, the imported contact hidden');
    check('An account with no Opportunity board: the tile counts new contacts per source (Added by hand 2, Imported 1) and says Contacts shows everyone from a source; tapping Added by hand opens /contacts?source=manual with the filter set and the imported contact hidden');
    await p.context().close();
  });
});

describe('agent on a laptop (light)', () => {
  it('sees the chips and can change a card it can see', async () => {
    const p = await newPage(people.agent, { scheme: 'light' });
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await expect(oppCard(p, 'Priya Kapoor').locator('[data-lead-source]').innerText()).resolves.toBe('Referral');
    await openOppCard(p, 'Priya Kapoor');
    await expect(p.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).isVisible()).resolves.toBe(true);
    await snap(p, 'agent', 'light-priya-card', 'Agent, light mode: Priya Kapoor\'s card, Referral with the change button');
    await p.keyboard.press('Escape');
    await p.goto(`${app()}/dashboard?range=7`);
    await p.getByTestId('leads-by-source').waitFor({ timeout: 20_000 });
    notes.push(`Agent's Leads by source, 7 days: ${(await tileRows(p)).join(', ')}`);
    await p.getByTestId('leads-by-source').scrollIntoViewIfNeeded();
    await snap(p, 'agent', 'light-dashboard', 'Agent, light mode: Leads by source with the agent\'s own visibility');
    check('Agent (light mode): the chips show on the Opportunity board; the change button shows on a card the agent can see; the Dashboard tile shows the agent\'s visible leads');
    await p.context().close();
  });
});

describe('viewer', () => {
  it('on a laptop: sees the chips and no edit control anywhere, and no website form in Settings', async () => {
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await expect.poll(() => chipsOn(p, 'opportunity-board'), { timeout: 15_000 }).toContain('Priya Kapoor=referral');
    await openOppCard(p, 'Priya Kapoor');
    const sheet = p.getByTestId('enquiry-detail');
    await expect(sheet.getByTestId('lead-source-field').innerText()).resolves.toContain('Referral');
    await expect(pencil(p).count()).resolves.toBe(0);
    await snap(p, 'viewer', 'card-no-edit', 'Viewer: Priya Kapoor\'s card shows Referral and no change button');
    await p.keyboard.press('Escape');

    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await boardCard(p, 'Sana 12-week renewal').waitFor({ timeout: 20_000 });
    await boardCard(p, 'Sana 12-week renewal').locator('button').first().click();
    await expect.poll(() => field(p).innerText(), { timeout: 15_000 }).toContain('Imported');
    await expect(pencil(p).count()).resolves.toBe(0);

    await p.goto(`${app()}/contacts`);
    await p.locator('main table tbody').getByText('Neha Gupta').first().click({ timeout: 20_000 });
    const detail = p.locator('[data-slot="sheet-content"]').last();
    await expect.poll(() => detail.getByTestId('lead-source-field').innerText(), { timeout: 15_000 }).toContain('Meta ad');
    await expect(pencil(p).count()).resolves.toBe(0);
    await snap(p, 'viewer', 'contact-no-edit', 'Viewer: Neha Gupta\'s contact shows Meta ad and no change button');

    await p.goto(`${app()}/inbox?c=${priyaChat}`);
    await p.getByTestId('lead-source-field').first().waitFor({ timeout: 20_000 });
    await expect(pencil(p).count()).resolves.toBe(0);

    await p.goto(`${app()}/settings?tab=deals`);
    await settle(p);
    await expect(p.getByTestId('website-form-card').count()).resolves.toBe(0);
    check('Viewer: chips on the Opportunity board, the custom board card form, Contacts and the inbox contact panel, with no "Change lead source" button on any of them; no Website form in Settings');
    await p.context().close();
  });

  it('on a phone (dark): the chips and no edit control', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await snap(p, 'viewer', 'phone-board', 'Phone, viewer: Opportunity cards with their chips');
    await openOppCard(p, 'Priya Kapoor');
    await expect(p.getByTestId('enquiry-detail').getByTestId('lead-source-field').innerText()).resolves.toContain('Referral');
    await expect(pencil(p).count()).resolves.toBe(0);
    await snap(p, 'viewer', 'phone-card', 'Phone, viewer: Priya Kapoor\'s card, Referral, nothing to change');
    check('Phone (390px), viewer: Opportunity cards show their chips; the card shows Referral with no change button');
    await p.context().close();
  });
});

describe('owner on a phone (light)', () => {
  it('chips, the change button, the filter and the tile are finger-sized; nothing scrolls sideways', async () => {
    const p = await newPage(people.owner, { phone: true, scheme: 'light' });
    await p.goto(`${app()}/boards`);
    await oppCard(p, 'Priya Kapoor').waitFor({ timeout: 20_000 });
    await settle(p);
    const filterSmall = await smallTargets(p, '[data-testid="lead-source-filter"]');
    expect(filterSmall, 'the filter is at least 44px').toEqual([]);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    await snap(p, 'owner', 'phone-light-board', 'Phone, light mode: Opportunity board with chips and the Lead source filter');
    await openOppCard(p, 'Priya Kapoor');
    const sheetSmall = await smallTargets(p, '[data-testid="enquiry-detail"] [data-testid="lead-source-field"]');
    notes.push(`Phone, owner light, under 44x44 in the card's lead source field: ${sheetSmall.join(', ') || 'none'}`);
    expect(sheetSmall, 'the change button is at least 44px').toEqual([]);
    await p.getByTestId('enquiry-detail').getByRole('button', { name: 'Change lead source' }).click();
    await p.getByTestId('lead-source-editor').waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'phone-light-editor', 'Phone, light mode: the lead source editor open on Priya\'s card');
    await p.getByTestId('lead-source-editor').getByRole('button', { name: 'Cancel' }).click();

    await p.goto(`${app()}/dashboard?range=7`);
    const tile = p.getByTestId('leads-by-source');
    await tile.waitFor({ timeout: 20_000 });
    await tile.scrollIntoViewIfNeeded();
    const tileSmall = await smallTargets(p, '[data-testid="leads-by-source"]');
    notes.push(`Phone, owner light, under 44x44 in Leads by source: ${tileSmall.join(', ') || 'none'}`);
    expect(tileSmall, 'tile rows are at least 44px tall').toEqual([]);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    // Round 2: on a phone four headings (no value column), each over its column.
    const phoneHeads = await tileHeadings(p);
    notes.push(`Tile headings against the first row (phone): ${JSON.stringify(phoneHeads.pairs)}`);
    expect(phoneHeads.off, 'each heading over its own column on a phone').toEqual([]);
    const enFit = await tileOverflowIn(p, { sources: {}, tile: {} });
    expect(enFit.over, 'English words fit').toEqual([]);
    expect(enFit.split, 'no English word split across lines').toEqual([]);
    await snap(p, 'owner', 'phone-light-dashboard', 'Phone, light mode: Leads by source (rows 44px tall)');
    // Spanish words swapped in (the build is English): every heading and
    // source name still fits its box (names may take two lines).
    const esFit = await tileOverflowIn(p, ES_TILE);
    notes.push(`Phone tile with Spanish words: ${JSON.stringify(esFit)}`);
    expect(esFit.over, 'Spanish words fit').toEqual([]);
    expect(esFit.split, 'no Spanish word split across lines ("Recomendación" on one line)').toEqual([]);
    expect(esFit.wide).toBeLessThanOrEqual(1);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    await tile.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'phone-light-dashboard-es', 'Phone: the tile with Spanish words swapped in ("Origen", "Clientes", "Anuncio de Meta", "Recomendación"): nothing cut off or split mid-word');

    await p.goto(`${app()}/settings?tab=deals`);
    await p.getByTestId('website-form-card').waitFor({ timeout: 20_000 });
    await p.getByTestId('website-form-snippet').waitFor({ timeout: 15_000 });
    const formSmall = await smallTargets(p, '[data-testid="website-form-card"]');
    notes.push(`Phone, owner light, under 44x44 in the Website form card: ${formSmall.join(', ') || 'none'}`);
    expect(formSmall, 'website form buttons are at least 44px').toEqual([]);
    expect((await sidewaysOverflow(p)).document).toBeLessThanOrEqual(1);
    await p.getByTestId('website-form-card').scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'phone-light-settings', 'Phone, light mode: the Website form card (code scrolls inside its box)');
    check('Phone (390px), owner in light mode: the Lead source filter, the change button, the tile rows and the website form buttons are at least 44x44; no screen scrolls sideways; the tile\'s headings sit over their columns and its English and Spanish words fit (nothing cut off)');
    await p.context().close();
  });

  it('on a phone (dark): the Dashboard tile and Contacts filter', async () => {
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/dashboard?range=30`);
    const tile = p.getByTestId('leads-by-source');
    await tile.waitFor({ timeout: 20_000 });
    await tile.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'phone-dark-dashboard', 'Phone, dark mode: Leads by source, 30 days');
    await p.goto(`${app()}/contacts`);
    await p.getByTestId('lead-source-filter').first().waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await smallTargets(p, '[data-testid="lead-source-filter"]')).toEqual([]);
    await pickFilter(p, 'Website');
    await p.locator('main').getByText(VISITOR.name).first().waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'phone-dark-contacts-filter', `Phone, dark mode: Contacts filtered to Website, ${VISITOR.name}`);
    check('Phone (390px), owner in dark mode: the tile shows; Contacts filtered to Website lists the website visitor');
    await p.context().close();
  });
});

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    check(`Uncaught page errors in the run: ${pageErrors.length}`);
    expect(pageErrors).toEqual([]);
  });
});
