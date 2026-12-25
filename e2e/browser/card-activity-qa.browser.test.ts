// Card activity (part 4): the tester's own end-to-end checks, written
// independently of card-activity.browser.test.ts (the coder's). Real
// Chromium on the production build (fresh Postgres, local AWS fakes).
//
// What this covers that the coder's test doesn't:
//   - custom board, deal form: rename, assign / reassign, set / change the
//     expected close date; Mark as Won, Reopen, Mark as Lost; a lost reason
//     changed afterwards (no screen does that, so it is written as the
//     owner in SQL, the way the form's save would)
//   - Opportunity board: Mark as lost with a reason, moved back (reopened),
//     made a coaching client (won)
//   - contact changes from the Contacts screen: tag added and removed, name
//     and phone; a note added and deleted (edited in SQL as the owner: the
//     Contacts screen has no edit button for a note)
//   - an automation run by the scheduled job (add a tag, add a card):
//     "Automation: <name>"
//   - "Show older" with 61 entries (60 of them in one transaction: same
//     timestamp, so the page boundary relies on the key), its shimmer
//   - an agent who can't open a card: not on the board, and the database
//     refuses its history; the Settings activity log hidden for agent and
//     viewer (and refused by the server)
//   - no repeated card_activity calls over 20 s of idling
//   - a failed load (server error, and the network dropping)
//   - Spanish strings in the phone layout (the app's language is fixed at
//     build time, NEXT_PUBLIC_APP_LOCALE, so the strings are swapped in)
//
// Screenshots: e2e-screenshots/card-activity-qa/ with report.md.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/card-activity-qa.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page, type Request } from 'playwright';
import { createTranslator } from 'next-intl';

import { anonymous, createCoach, pgClient, type Coach } from '../session';
import es from '../../messages/es.json';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/card-activity-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = { owner: 'Asha Owner', agent: 'Ravi Agent', viewer: 'Vik Viewer' };
const RENEWALS = ['Due soon', 'Reminded', 'Renewed', 'Not renewing'];
const KAVYA = 'Kavya Iyer';
const KAVYA2 = 'Kavya R. Iyer';
const ROHAN_OLD = 'Rohan 8-week plan';
const ROHAN_NEW = 'Rohan 12-week plan';
const BULK = 'Bulk history card';
const PRIVATE = 'Private renewal';
const AGENT_OWN = 'Ravi own renewal';
const AUTOMATION = 'Hot lead tagger';
const AUTO_CARD = 'Kavya auto renewal';
const NOTE1 = 'Wants mornings only; budget around 8k a month.';
const NOTE1_EDITED = 'Wants mornings only; budget around 10k a month.';
const NOTE2 = 'Duplicate note, to be deleted.';

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let opportunityId = '';
let renewalsId = '';
let kavyaContact = '';
let kavyaDeal = '';
let kavyaChat = '';
let rohanDeal = '';
let bulkDeal = '';
let privateDeal = '';
let agentDeal = '';
let autoDeal = '';
let hotTag = '';
let ren: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const findings: string[] = [];
const pageErrors: string[] = [];
const notes: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Card activity (part 4): tester QA browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Findings',
      ...(findings.length ? findings.map((c) => `- ${c}`) : ['- none']),
      '',
      '## Notes',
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

async function snap(p: Page, who: Role, name: string, note: string, opts: { settle?: boolean } = {}) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  if (opts.settle !== false) await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${note} |`);
  writeReport();
}

async function newPage(
  who: Coach,
  opts: { phone?: boolean; scheme?: 'dark' | 'light'; errors?: string[] } = {},
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: opts.scheme ?? 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
  const sink = opts.errors ?? pageErrors;
  ctx.on('page', (p) => p.on('pageerror', (e) => sink.push(`${who.name} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  const p = await ctx.newPage();
  if (opts.scheme === 'light') await p.addInitScript(() => localStorage.setItem('wacrm.mode', 'light'));
  return p;
}

const isActivityCall = (r: Request) => r.url().includes('/api/data') && (r.postData() ?? '').includes('card_activity');
const isOlderCall = (r: Request) => isActivityCall(r) && !/p_before_at\\?"\s*:\s*null/.test(r.postData() ?? '');

const activity = (p: Page) => p.getByTestId('card-activity');
const lines = (p: Page) => activity(p).getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  lines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));
const lineKinds = (p: Page) => lines(p).evaluateAll((els) => els.map((e) => e.getAttribute('data-kind') ?? ''));
const filterChip = (p: Page, f: string) => p.getByTestId(`card-activity-filter-${f}`);
const boardCard = (p: Page, title: string) => p.getByTestId('pipeline-board').locator('[data-card-id]', { hasText: title }).first();
const dealForm = (p: Page) => p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });

async function stageIds(pipelineId: string): Promise<Record<string, string>> {
  const r = await sql.query(`SELECT id, coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1`, [pipelineId]);
  return Object.fromEntries(r.rows.map((row) => [row.k as string, row.id as string]));
}

async function dealRow(id: string) {
  return (await sql.query(`SELECT stage_id, status, title, assigned_to, expected_close_date::text AS close, lost_reason FROM deals WHERE id = $1`, [id])).rows[0];
}

/** Runs `fn` inside one transaction signed in as `userId` (auth.uid()), as the app's own writes are. */
async function asUser(userId: string, fn: () => Promise<void>) {
  await sql.query('BEGIN');
  try {
    await sql.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await fn();
    await sql.query('COMMIT');
  } catch (e) {
    await sql.query('ROLLBACK');
    throw e;
  }
}

async function notPointer(p: Page, root: string): Promise<string[]> {
  return p.evaluate((rootSel) => {
    const sel = 'button, a[href], select, summary, [role="button"], [role="tab"]';
    const bad: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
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

async function smallTargets(p: Page, root: string): Promise<string[]> {
  return p.evaluate(
    ([min, rootSel]) => {
      const sel = 'button, a[href], select, [role="button"], [role="tab"]';
      const out: string[] = [];
      for (const scope of Array.from(document.querySelectorAll(rootSel as string))) {
        for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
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

/** Opens a contact's card on the Opportunity board and its Activity tab. */
async function openOpportunityActivity(p: Page, name: string) {
  await p.goto(`${app()}/boards`);
  await p.getByRole('button', { name: `Open ${name}`, exact: true }).click({ timeout: 20_000 });
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
  await p.getByTestId('enquiry-tab-activity').click();
  await lines(p).first().waitFor({ timeout: 15_000 });
}

/** Opens a card on Coaching renewals (its form) and, unless told not to, its Activity tab. */
async function openRenewal(p: Page, title: string, tab: 'activity' | 'details' = 'activity') {
  await p.goto(`${app()}/boards?board=${renewalsId}`);
  await boardCard(p, title).waitFor({ timeout: 20_000 });
  await settle(p);
  await boardCard(p, title).locator('button').first().click();
  await dealForm(p).waitFor({ timeout: 15_000 });
  if (tab === 'activity') {
    await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
    await lines(p).first().waitFor({ timeout: 15_000 });
  }
}

/** Opens a contact on the Contacts screen; returns its sheet. */
async function openContact(p: Page, name: string) {
  await p.goto(`${app()}/contacts`);
  await p.locator('main').getByText(name, { exact: true }).first().click({ timeout: 20_000 });
  const sheet = p.locator('[data-slot="sheet-content"]').last();
  await sheet.getByRole('tab', { name: 'Details' }).waitFor({ timeout: 15_000 });
  return sheet;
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
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;

  // Kavya: a WhatsApp enquiry, her chat unassigned (the agent can't see it), two messages today.
  kavyaContact = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811600001',$3) RETURNING id`, [owner, acct, KAVYA])).rows[0].id as string;
  kavyaChat = (await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`, [owner, acct, kavyaContact])).rows[0].id as string;
  kavyaDeal = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3) AS id`, [acct, kavyaContact, kavyaChat])).rows[0].id as string;
  for (const [who, text] of [['customer', 'Hi, what are your fees?'], ['agent', 'Hi Kavya, plans start at 8k a month.']] as const) {
    await sql.query(
      `INSERT INTO messages (conversation_id, sender_type, sender_id, sender_name, content_type, content_text, status, created_at)
       VALUES ($1,$2,$3,$4,'text',$5,'delivered', clock_timestamp())`,
      [kavyaChat, who, who === 'agent' ? owner : null, who === 'agent' ? NAMES.owner : null, text],
    );
  }

  // Coaching renewals, a second board.
  renewalsId = (await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Coaching renewals', now() + interval '1 second') RETURNING id`, [owner, acct])).rows[0].id as string;
  for (const [i, name] of RENEWALS.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [renewalsId, name, i]);
  }
  ren = await stageIds(renewalsId);
  const contact = async (name: string, phone: string, userId = owner) =>
    (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [userId, acct, phone, name])).rows[0].id as string;
  const addDeal = async (userId: string, contactId: string, title: string, value: number) => {
    let id = '';
    await asUser(userId, async () => {
      id = (
        await sql.query(
          `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'open','INR') RETURNING id`,
          [userId, acct, contactId, renewalsId, ren['Due soon'], title, value],
        )
      ).rows[0].id as string;
    });
    return id;
  };
  rohanDeal = await addDeal(owner, await contact('Rohan Mehta', '+919811600002'), ROHAN_OLD, 9999);
  privateDeal = await addDeal(owner, await contact('Dev Malhotra', '+919811600003'), PRIVATE, 15999);
  agentDeal = await addDeal(people.agent.id, await contact('Ira Kapoor', '+919811600004', people.agent.id), AGENT_OWN, 4999);

  // 61 entries on one card: added, then 60 value changes in ONE transaction
  // (all with the same occurred_at: paging must go by the entry key too).
  bulkDeal = await addDeal(owner, await contact('Bulk Tester', '+919811600005'), BULK, 1000);
  await asUser(owner, async () => {
    for (let i = 1; i <= 60; i++) await sql.query(`UPDATE deals SET value = $2 WHERE id = $1`, [bulkDeal, 1000 + i]);
  });

  // Tags, and an automation the scheduled job will run for Kavya: tag her
  // "Hot lead", then add a card for her on Coaching renewals.
  hotTag = (await sql.query(`INSERT INTO tags (user_id, account_id, name, color) VALUES ($1,$2,'Hot lead','#ef4444') RETURNING id`, [owner, acct])).rows[0].id as string;
  await sql.query(`INSERT INTO tags (user_id, account_id, name, color) VALUES ($1,$2,'VIP','#8b5cf6')`, [owner, acct]);
  const automation = (
    await sql.query(
      `INSERT INTO automations (user_id, account_id, name, trigger_type, trigger_config, is_active) VALUES ($1,$2,$3,'new_contact','{}'::jsonb, true) RETURNING id`,
      [owner, acct, AUTOMATION],
    )
  ).rows[0].id as string;
  await sql.query(`INSERT INTO automation_steps (automation_id, step_type, step_config, position) VALUES ($1,'add_tag',$2,0)`, [automation, JSON.stringify({ tag_id: hotTag })]);
  await sql.query(`INSERT INTO automation_steps (automation_id, step_type, step_config, position) VALUES ($1,'create_deal',$2,1)`, [
    automation,
    JSON.stringify({ pipeline_id: renewalsId, stage_id: ren['Due soon'], title: AUTO_CARD, value: 7999 }),
  ]);
  // Parked until the run below, so nothing else starts it first.
  await sql.query(
    `INSERT INTO automation_pending_executions (automation_id, user_id, account_id, contact_id, next_step_position, context, status, run_at)
     VALUES ($1,$2,$3,$4,0,'{}'::jsonb,'pending', now() + interval '1 day')`,
    [automation, owner, acct, kavyaContact],
  );

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('custom board: the deal form', () => {
  it('owner (light) renames, assigns and sets a close date; then reassigns and changes the date', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await openRenewal(p, ROHAN_OLD, 'details');
    const form = dealForm(p);
    await form.getByPlaceholder('Card title').fill(ROHAN_NEW);
    await form.locator('select').filter({ has: p.locator('option', { hasText: 'Unassigned' }) }).selectOption({ label: NAMES.agent });
    await form.locator('input[type="date"]').fill('2027-01-15');
    await snap(p, 'owner', 'rohan-edit', `Deal form: title ${ROHAN_NEW}, assigned to Ravi Agent, close date 15 Jan 2027`);
    await form.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(rohanDeal)).title, { timeout: 15_000 }).toBe(ROHAN_NEW);
    expect((await dealRow(rohanDeal)).close).toBe('2027-01-15');

    await openRenewal(p, ROHAN_NEW, 'details');
    await dealForm(p).locator('select').filter({ has: p.locator('option', { hasText: 'Unassigned' }) }).selectOption({ label: NAMES.owner });
    await dealForm(p).locator('input[type="date"]').fill('2027-02-01');
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(rohanDeal)).close, { timeout: 15_000 }).toBe('2027-02-01');
    check(`Owner saved "${ROHAN_OLD}" → "${ROHAN_NEW}", assigned Ravi Agent, close 2027-01-15; then reassigned to Asha Owner, close 2027-02-01 (saved in the database)`);
    await p.context().close();
  });

  it('owner marks it won, reopens it, marks it lost (each from the form)', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    for (const [button, status] of [['Mark as Won', 'won'], ['Reopen card', 'open'], ['Mark as Lost', 'lost']] as const) {
      await openRenewal(p, ROHAN_NEW, 'details');
      await dealForm(p).getByRole('button', { name: button }).click();
      await expect.poll(async () => (await dealRow(rohanDeal)).status, { timeout: 15_000 }).toBe(status);
    }
    // No screen changes a lost reason after the fact (the custom board's form
    // has no reason field): written as the owner, as a save would.
    await asUser(people.owner.id, async () => {
      await sql.query(`UPDATE deals SET lost_reason = 'timing' WHERE id = $1`, [rohanDeal]);
    });
    check('Owner pressed Mark as Won, Reopen card, Mark as Lost in the form (status won → open → lost in the database); lost reason then set to "timing" as the owner (SQL: no screen for it)');
    await p.context().close();
  });

  it('the Activity tab shows every one of those, newest first, with old → new values', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await openRenewal(p, ROHAN_NEW);
    const texts = await lineTexts(p);
    notes.push(`${ROHAN_NEW}, owner, All: ${texts.join(' | ')}`);
    const A = 'Asha Owner Owner';
    const date = (s: string) => s; // dates checked by regex below
    // Set for the first time (Mark as Lost on a custom board saves no reason).
    expect(texts[0]).toBe(`${A} set why it was lost: Not the right time`);
    expect(texts[1]).toBe(`${A} marked the card lost`);
    expect(texts[2]).toBe(`${A} reopened the card`);
    expect(texts[3]).toBe(`${A} marked the card won`);
    expect(texts[4]).toBe(`${A} gave the card to Asha Owner (was Ravi Agent)`);
    expect(texts[5]).toMatch(new RegExp(`^${A} changed the expected close date from (15 Jan 2027|Jan 15, 2027) to (1 Feb 2027|Feb 1, 2027)$`));
    expect(texts[6]).toBe(`${A} renamed the card from “${ROHAN_OLD}” to “${ROHAN_NEW}”`);
    expect(texts[7]).toBe(`${A} gave the card to Ravi Agent`);
    expect(texts[8]).toMatch(new RegExp(`^${A} set the expected close date to (15 Jan 2027|Jan 15, 2027)$`));
    expect(texts[9]).toBe(`${A} added the card`);
    expect(texts.length).toBe(10);
    void date;
    await snap(p, 'owner', 'rohan-activity-light', `${ROHAN_NEW}, Activity (light): lost reason, lost, reopened, won, reassigned, close date, rename, assigned, added`);

    await filterChip(p, 'stage').click();
    await expect.poll(() => lineTexts(p), { timeout: 10_000 }).toEqual([`${A} marked the card lost`, `${A} reopened the card`, `${A} marked the card won`]);
    await snap(p, 'owner', 'rohan-filter-stage', 'Stage moves: lost, reopened, won only');
    await filterChip(p, 'edit').click();
    await expect.poll(async () => (await lineKinds(p)).length, { timeout: 10_000 }).toBe(6);
    expect(new Set(await lineKinds(p))).toEqual(new Set(['edit']));
    await filterChip(p, 'call').click();
    await activity(p).getByTestId('card-activity-empty').waitFor({ timeout: 10_000 });
    check(`${ROHAN_NEW}: Activity shows, newest first: ${texts.join(' / ')}. Stage moves filter: lost, reopened, won; Edits: the 6 edit lines; Calls: empty`);
    findings.push('Low: no screen can change a lost reason on a custom board (only SQL here)');
    await p.context().close();
  });
});

describe('Opportunity board and the contact', () => {
  it('owner marks Kavya lost (Too expensive), then moves her back to Replied', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Actions for ${KAVYA}` }).click({ timeout: 20_000 });
    await p.getByRole('menuitem', { name: 'Mark as lost' }).click();
    const dlg = p.getByRole('dialog');
    await dlg.getByRole('radio', { name: 'Too expensive' }).click();
    await dlg.getByRole('button', { name: 'Mark as lost' }).click();
    const opp = await stageIds(opportunityId);
    await expect.poll(async () => (await dealRow(kavyaDeal)).status, { timeout: 15_000 }).toBe('lost');
    expect((await dealRow(kavyaDeal)).lost_reason).toBe('price');
    await settle(p);
    await p.getByRole('button', { name: `Actions for ${KAVYA}` }).click({ timeout: 20_000 });
    await p.getByRole('menuitem', { name: 'Move to' }).click();
    await p.getByRole('menuitem', { name: 'Replied', exact: true }).click();
    await expect.poll(async () => (await dealRow(kavyaDeal)).stage_id, { timeout: 15_000 }).toBe(opp.replied);
    expect((await dealRow(kavyaDeal)).status).toBe('open');
    check('Owner, Opportunity board: card menu → Mark as lost → "Too expensive" (status lost, reason price); then Move to → Replied (status open)');
    await p.context().close();
  });

  it('owner tags and untags Kavya, renames her, changes her phone; adds two notes and deletes one', async () => {
    const p = await newPage(people.owner);
    let sheet = await openContact(p, KAVYA);
    await sheet.getByRole('tab', { name: 'Tags' }).click();
    const vip = sheet.getByRole('button', { name: 'VIP' });
    await vip.click();
    await expect.poll(async () => Number((await sql.query(`SELECT count(*) FROM contact_tags WHERE contact_id=$1`, [kavyaContact])).rows[0].count), { timeout: 10_000 }).toBe(1);
    await p.waitForTimeout(500);
    await vip.click();
    await expect.poll(async () => Number((await sql.query(`SELECT count(*) FROM contact_tags WHERE contact_id=$1`, [kavyaContact])).rows[0].count), { timeout: 10_000 }).toBe(0);

    await sheet.getByRole('tab', { name: 'Details' }).click();
    const inputs = sheet.locator('fieldset input');
    await inputs.nth(0).fill(KAVYA2);
    await inputs.nth(1).fill('+919811600009');
    await sheet.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await sql.query(`SELECT name FROM contacts WHERE id=$1`, [kavyaContact])).rows[0].name, { timeout: 10_000 }).toBe(KAVYA2);

    sheet = await openContact(p, KAVYA2);
    await sheet.getByRole('tab', { name: 'Notes' }).click();
    const noteBox = sheet.getByPlaceholder('Write a note...');
    const noteCount = async () => Number((await sql.query(`SELECT count(*) FROM contact_notes WHERE contact_id=$1`, [kavyaContact])).rows[0].count);
    for (const [i, n] of [NOTE1, NOTE2].entries()) {
      await noteBox.fill(n);
      await sheet.getByRole('button', { name: 'Add Note' }).click();
      await expect.poll(noteCount, { timeout: 15_000 }).toBe(i + 1);
      // The box empties once the save is done; typing before that is lost.
      await expect.poll(() => noteBox.inputValue(), { timeout: 15_000 }).toBe('');
      await sheet.locator('div.group', { hasText: n }).first().waitFor({ timeout: 15_000 });
    }
    // The delete button shows on hover (and has no accessible name).
    const doomed = sheet.locator('div.group', { hasText: NOTE2 });
    await doomed.hover();
    await doomed.locator('button').click();
    await expect.poll(async () => Number((await sql.query(`SELECT count(*) FROM contact_notes WHERE contact_id=$1`, [kavyaContact])).rows[0].count), { timeout: 10_000 }).toBe(1);
    // No edit button for a note on the Contacts screen: edited as the owner.
    await asUser(people.owner.id, async () => {
      await sql.query(`UPDATE contact_notes SET note_text = $2 WHERE contact_id = $1`, [kavyaContact, NOTE1_EDITED]);
    });
    check(`Owner, Contacts: tag VIP added then removed (Tags tab), name ${KAVYA} → ${KAVYA2} and phone changed (Details), two notes added and one deleted (Notes tab, hover → bin); the remaining note edited as the owner (SQL: no edit button)`);
    await p.context().close();
  });

  it('the scheduled job runs the automation: tags Kavya and adds a card for her', async () => {
    await sql.query(`UPDATE automation_pending_executions SET run_at = now() - interval '1 minute' WHERE contact_id = $1`, [kavyaContact]);
    const res = await anonymous('/api/automations/cron', { headers: { authorization: `Bearer ${inject('e2e').cronSecret}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    notes.push(`Cron answer: ${JSON.stringify(body)}`);
    await expect.poll(async () => Number((await sql.query(`SELECT count(*) FROM contact_tags WHERE contact_id=$1 AND tag_id=$2`, [kavyaContact, hotTag])).rows[0].count), { timeout: 15_000 }).toBe(1);
    const auto = await sql.query(`SELECT id FROM deals WHERE title = $1`, [AUTO_CARD]);
    expect(auto.rows.length).toBe(1);
    autoDeal = auto.rows[0].id as string;
    const log = await sql.query(
      `SELECT action, record_table, actor_user_id, actor_kind, actor_label FROM audit_log WHERE account_id=$1 AND actor_kind IS NOT NULL ORDER BY id`,
      [people.owner.accountId],
    );
    notes.push(`Automation-made audit entries: ${JSON.stringify(log.rows)}`);
    expect(log.rows.map((r) => [r.action, r.record_table, r.actor_kind, r.actor_label])).toEqual([
      ['tag_added', 'contacts', 'automation', AUTOMATION],
      ['create', 'deals', 'automation', AUTOMATION],
    ]);
    check(`Scheduled job (/api/automations/cron) ran "${AUTOMATION}": Kavya got the tag Hot lead and the card "${AUTO_CARD}" was added; both audit entries carry actor_kind automation and the automation's name`);
  });

  it('owner makes Kavya a coaching client (the Make client call): her card goes to Won', async () => {
    const res = await people.owner.fetch('/api/coaching/clients', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contactId: kavyaContact,
        dealId: kavyaDeal,
        packageName: '12-week Fat Loss',
        startDate: new Date().toISOString().slice(0, 10),
        lengthWeeks: 12,
        checkinWeekday: 1,
        checkinTime: '09:00',
        sendWelcome: false,
      }),
    });
    expect(res.status).toBe(201);
    await expect.poll(async () => (await dealRow(kavyaDeal)).status, { timeout: 10_000 }).toBe('won');
    check('Owner: Make client (POST /api/coaching/clients, package "12-week Fat Loss", as the screen sends it) → Kavya\'s card status won');
  });

  it('Kavya\'s Activity tab (owner, dark): every change, the automation by name, and the filters', async () => {
    const p = await newPage(people.owner);
    await openOpportunityActivity(p, KAVYA2);
    const texts = await lineTexts(p);
    notes.push(`${KAVYA2}, owner, All: ${texts.join(' | ')}`);
    const A = 'Asha Owner Owner';
    const want: (string | RegExp)[] = [
      // Make client: the client line and the move to Won (one save each;
      // the move and "won" are one line).
      /^Asha Owner Owner (made them a coaching client: 12-week Fat Loss|marked the card won \(from Replied\))$/,
      /^Asha Owner Owner (made them a coaching client: 12-week Fat Loss|marked the card won \(from Replied\))$/,
      `Automation: ${AUTOMATION} added the tag Hot lead`,
      `${A} edited a note`,
      `${A} deleted a note`,
      `${A} added a note`,
      `${A} added a note`,
      `${A} changed the name from ${KAVYA} to ${KAVYA2}`,
      `${A} changed the phone number from +919811600001 to +919811600009`,
      `${A} removed the tag VIP`,
      `${A} added the tag VIP`,
      `${A} reopened the card and moved it from Lost to Replied`,
      `${A} marked the card lost: Too expensive (from New)`,
      /^WhatsApp 2 messages, last reply from Asha Owner$/,
      'System created the card from a WhatsApp message',
    ];
    const misses: string[] = [];
    for (const [i, w] of want.entries()) {
      const ok = typeof w === 'string' ? texts[i] === w : w.test(texts[i] ?? '');
      if (!ok) misses.push(`#${i}: wanted ${String(w)}, got ${JSON.stringify(texts[i])}`);
    }
    expect(misses, 'lines in order').toEqual([]);
    expect(texts.length).toBe(want.length);
    // The two Make client lines are both there, once each (no separate
    // "moved to Won" line next to "marked the card won").
    expect(texts.slice(0, 2).sort()).toEqual([`${A} made them a coaching client: 12-week Fat Loss`, `${A} marked the card won (from Replied)`].sort());
    const noteBoxes = await lines(p).filter({ hasText: 'note' }).allInnerTexts();
    expect(noteBoxes.some((t) => t.includes(NOTE1_EDITED)), 'edited note text shown').toBe(true);
    expect(noteBoxes.some((t) => t.includes(NOTE2)), 'deleted note text shown under "deleted a note"').toBe(true);
    // On a laptop all six filter chips are in view (they wrap; nothing is
    // cut off behind a hidden sideways scroll).
    const cut = await activity(p)
      .locator('[role="group"]')
      .first()
      .evaluate((g) => {
        const box = g.getBoundingClientRect();
        return Array.from(g.querySelectorAll('button'))
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return r.right > box.right + 1 || r.left < box.left - 1 || r.width === 0;
          })
          .map((b) => b.textContent);
      });
    expect(cut, 'filter chips cut off on a 1440px screen').toEqual([]);
    expect(await activity(p).locator('[role="group"] button').count()).toBe(6);
    await snap(p, 'owner', 'kavya-activity-all', `${KAVYA2}, Activity, All (top, 1440px): all six filter chips in view; client, won, automation tag, notes`);
    await activity(p).locator('div.overflow-y-auto').last().evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await snap(p, 'owner', 'kavya-activity-all-bottom', `${KAVYA2}, Activity, All (scrolled): contact edits, tags, lost/reopen, WhatsApp line, created`);

    const byFilter: Record<string, number> = {};
    for (const f of ['stage', 'edit', 'note', 'message', 'call']) {
      await filterChip(p, f).click();
      await expect(filterChip(p, f).getAttribute('aria-pressed')).resolves.toBe('true');
      await p.waitForTimeout(300);
      await activity(p).locator('[data-testid="card-activity-line"], [data-testid="card-activity-empty"]').first().waitFor({ timeout: 10_000 });
      const kinds = await lineKinds(p);
      byFilter[f] = kinds.length;
      expect(kinds.every((k) => k === f), `filter ${f}: only its lines (${kinds.join(',')})`).toBe(true);
      if (f === 'edit') await snap(p, 'owner', 'kavya-filter-edits', 'Edits: client, automation tag, name, phone, tags');
    }
    expect(byFilter).toEqual({ stage: 3, edit: 6, note: 4, message: 1, call: 0 });
    check(`${KAVYA2}, owner: Activity shows all ${texts.length} lines in order: ${texts.join(' / ')}; the edited and the deleted note texts show in boxes; filters: ${JSON.stringify(byFilter)}`);

    const bad = await notPointer(p, '[data-testid="enquiry-detail"]');
    expect(bad, 'hand cursor').toEqual([]);
    await p.context().close();
  });

  it('the automation\'s own card on the custom board says "Automation: Hot lead tagger"', async () => {
    const p = await newPage(people.owner);
    await openRenewal(p, AUTO_CARD);
    const texts = await lineTexts(p);
    notes.push(`${AUTO_CARD}, owner, All: ${texts.join(' | ')}`);
    // The card's own oldest line is the automation's; Kavya's earlier
    // contact history (chat, tags, notes) shows under it too, by design.
    const created = texts.filter((t) => /created the card|added the card/.test(t));
    expect(created).toEqual([`Automation: ${AUTOMATION} created the card`]);
    expect(texts).toContain(`Automation: ${AUTOMATION} added the tag Hot lead`);
    await snap(p, 'owner', 'auto-card-activity', `${AUTO_CARD}: "Automation: ${AUTOMATION} created the card" (and Kavya's contact history)`);
    check(`${AUTO_CARD} (made by the automation): its oldest line is "Automation: ${AUTOMATION} created the card"; all lines: ${texts.join(' / ')}`);
    await p.context().close();
  });

  it('the Settings activity log names the automation too (owner)', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/settings?tab=activity`);
    await p.getByTestId('activity-entry').first().waitFor({ timeout: 20_000 });
    await p.getByTestId('activity-entry').filter({ hasText: `Automation: ${AUTOMATION}` }).first().waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'settings-activity-automation', `Settings activity log: entries by "Automation: ${AUTOMATION}"`);
    check(`Owner, Settings → Activity log: entries by "Automation: ${AUTOMATION}" (not "System")`);
    await p.context().close();
  });
});

describe('Show older', () => {
  it('61 entries: 50 first, then the rest; none twice, none missed; a shimmer while it loads', async () => {
    const p = await newPage(people.owner);
    await openRenewal(p, BULK);
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 10_000 }).toBe(50);
    const older = activity(p).getByTestId('card-activity-older');
    await older.waitFor({ timeout: 10_000 });
    expect(await older.innerText()).toBe('Show older');
    expect(await older.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer');
    await older.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'bulk-show-older', `${BULK}: 50 lines, then the Show older button`);

    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await p.route('**/api/data**', async (route) => {
      if (isOlderCall(route.request())) await held;
      await route.continue().catch(() => {});
    });
    await older.click();
    await activity(p).getByTestId('card-activity-skeleton').waitFor({ timeout: 10_000 });
    expect(await activity(p).innerText()).not.toMatch(/loading|waking up|please wait/i);
    await activity(p).getByTestId('card-activity-skeleton').scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'bulk-older-loading', 'Show older pressed: a shimmer under the list, no loading text', { settle: false });
    release();
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 15_000 }).toBe(61);
    await p.unrouteAll({ behavior: 'ignoreErrors' });
    const texts = await lineTexts(p);
    expect(texts[60]).toBe('Asha Owner Owner added the card');
    expect(await older.count(), 'no more pages').toBe(0);
    const to = texts.slice(0, 60).map((t) => Number((t.match(/to ₹([\d,]+)$/)?.[1] ?? '').replace(/,/g, '')));
    expect(to).toEqual(Array.from({ length: 60 }, (_, i) => 1060 - i));
    expect(texts[0]).toBe('Asha Owner Owner changed the value from ₹1,059 to ₹1,060');
    await activity(p).locator('div.overflow-y-auto').last().evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await snap(p, 'owner', 'bulk-all-61', `${BULK}: all 61 lines after Show older, ending with "added the card"`);
    check(`"${BULK}" (61 entries, 60 written in one transaction with the same timestamp): first page 50 lines and a "Show older" button (hand cursor); pressing it shows a shimmer (no text) while the next page loads, then all 61: values ₹1,060 down to ₹1,001 each exactly once, then "added the card"; the button goes away`);
    await p.context().close();
  });

  it('phone (light, viewer): Show older is a 44px tap target and works', async () => {
    const p = await newPage(people.viewer, { phone: true, scheme: 'light' });
    await openRenewal(p, BULK);
    const older = activity(p).getByTestId('card-activity-older');
    await older.scrollIntoViewIfNeeded();
    const box = (await older.boundingBox())!;
    notes.push(`Phone, Show older: ${Math.round(box.width)}x${Math.round(box.height)}`);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(TAP_MIN);
    const small = await smallTargets(p, '[data-testid="card-activity"]');
    notes.push(`Phone, bulk card Activity, under 44x44: ${small.join(', ') || 'none'}`);
    expect(small).toEqual([]);
    await snap(p, 'viewer', 'phone-bulk-show-older', 'Phone, light, viewer: Show older at the bottom of 50 lines');
    await older.tap();
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 15_000 }).toBe(61);
    const wide = await activity(p).evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    check(`Phone (390px, light, viewer): "Show older" is ${Math.round(box.width)}x${Math.round(box.height)}; tapping it shows all 61 lines; nothing scrolls sideways`);
    await p.context().close();
  });
});

describe('who sees what', () => {
  it('viewer sees Kavya\'s full history (same lines as the owner)', async () => {
    const p = await newPage(people.viewer);
    await openOpportunityActivity(p, KAVYA2);
    const texts = await lineTexts(p);
    expect(texts.length).toBe(15); // won, lost and reopened fold their stage moves (3 lines fewer than round 1)
    expect(texts).toContain(`Automation: ${AUTOMATION} added the tag Hot lead`);
    await snap(p, 'viewer', 'kavya-activity', `Viewer: ${KAVYA2} Activity, all 15 lines`);
    check(`Viewer opens ${KAVYA2} and sees all 15 lines, the automation's included`);
    await p.context().close();
  });

  it('agent: a card they can\'t open is not on the board, and its history is refused', async () => {
    const p = await newPage(people.agent);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await boardCard(p, AGENT_OWN).waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await boardCard(p, PRIVATE).count(), 'private card hidden').toBe(0);
    expect(await boardCard(p, BULK).count(), 'bulk card hidden').toBe(0);
    await snap(p, 'agent', 'renewals-own-only', `Agent: Coaching renewals shows only "${AGENT_OWN}"`);
    await boardCard(p, AGENT_OWN).locator('button').first().click();
    await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
    await lines(p).first().waitFor({ timeout: 15_000 });
    expect(await lineTexts(p)).toEqual(['Ravi Agent Agent added the card']);
    await snap(p, 'agent', 'own-card-activity', `Agent: their own card's Activity`);

    await p.goto(`${app()}/boards`);
    await settle(p);
    expect(await p.getByRole('button', { name: `Open ${KAVYA2}`, exact: true }).count(), 'Kavya hidden from the agent').toBe(0);

    for (const [label, id] of [[PRIVATE, privateDeal], [KAVYA2, kavyaDeal], [BULK, bulkDeal]] as const) {
      const r = await people.agent.db.rpc('card_activity', { p_deal_id: id, p_filter: 'all', p_tz: 'Asia/Kolkata' });
      notes.push(`Agent card_activity(${label}): data=${JSON.stringify(r.data)} error=${r.error?.message}`);
      expect(r.data ?? null, `${label}: no rows`).toBeNull();
      expect(r.error?.message ?? '', `${label}: refused`).toMatch(/Card not found/);
    }
    const own = await people.agent.db.rpc('card_activity', { p_deal_id: agentDeal, p_filter: 'all', p_tz: 'Asia/Kolkata' });
    expect(own.error).toBeNull();
    expect((own.data as unknown[]).length).toBe(1);
    check(`Agent: Coaching renewals shows only their own card ("${AGENT_OWN}", whose history they can open); "${PRIVATE}" and "${BULK}" are not on the board and Kavya isn't on the Opportunity board; asking the database for those cards' history directly answers "Card not found" with no rows`);
    await p.context().close();
  });

  it('the Settings activity log stays owner/admin only (agent and viewer)', async () => {
    for (const r of ['agent', 'viewer'] as const) {
      const p = await newPage(people[r]);
      await p.goto(`${app()}/settings?tab=activity`);
      await settle(p);
      expect(await p.getByRole('heading', { name: 'Activity log' }).count(), `${r}: no activity log`).toBe(0);
      expect(await p.getByTestId('activity-entry').count()).toBe(0);
      await snap(p, r, 'settings-no-activity-log', 'Settings ?tab=activity: no activity log');
      const res = await people[r].fetch('/api/account/activity');
      notes.push(`${r} GET /api/account/activity: ${res.status}`);
      expect(res.status).toBe(403);
      await p.context().close();
    }
    check('Agent and viewer: /settings?tab=activity shows no activity log, and GET /api/account/activity answers 403');
  });
});

describe('quiet, failures and language', () => {
  it('no repeated card_activity calls while the tab sits open for 20 seconds', async () => {
    const p = await newPage(people.owner);
    const calls: number[] = [];
    const all: number[] = [];
    p.on('request', (r) => {
      if (r.url().includes('/api/data')) all.push(Date.now());
      if (isActivityCall(r)) calls.push(Date.now());
    });
    await openOpportunityActivity(p, KAVYA2);
    await settle(p);
    const before = calls.length;
    const allBefore = all.length;
    await p.waitForTimeout(20_000);
    notes.push(`Idle 20 s on the Activity tab: card_activity calls ${before} → ${calls.length}; all /api/data calls ${allBefore} → ${all.length}`);
    expect(before, 'one call to open the tab').toBe(1);
    expect(calls.length - before, 'no card_activity calls while idle').toBe(0);
    check(`Network: opening the Activity tab made ${before} card_activity call; 20 s idle made ${calls.length - before} more (other /api/data calls while idle: ${all.length - allBefore})`);
    await p.context().close();
  });

  it('a server error shows "Couldn\'t load" with Try again, which recovers', async () => {
    const p = await newPage(people.owner);
    let fail = true;
    await p.route('**/api/data**', async (route) => {
      if (fail && isActivityCall(route.request())) return route.fulfill({ status: 500, body: 'boom' });
      return route.continue().catch(() => {});
    });
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Open ${KAVYA2}`, exact: true }).click({ timeout: 20_000 });
    await p.getByTestId('enquiry-tab-activity').click();
    await activity(p).getByText("Couldn't load this card's history.").waitFor({ timeout: 15_000 });
    const retry = activity(p).getByRole('button', { name: 'Try again' });
    expect(await retry.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer');
    await snap(p, 'owner', 'activity-load-failed', 'Server error: "Couldn\'t load this card\'s history." with Try again');
    fail = false;
    await retry.click();
    await lines(p).first().waitFor({ timeout: 15_000 });
    expect((await lineTexts(p)).length).toBe(15);
    check('A server error on the history shows "Couldn\'t load this card\'s history." and a Try again button (hand cursor); Try again loads all 15 lines');
    await p.context().close();
  });

  it('the network dropping mid-load: the tab should still end in an error with Try again', async () => {
    const errors: string[] = [];
    const p = await newPage(people.owner, { errors });
    let drop = true;
    await p.route('**/api/data**', async (route) => {
      if (drop && isActivityCall(route.request())) return route.abort('internetdisconnected');
      return route.continue().catch(() => {});
    });
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Open ${KAVYA2}`, exact: true }).click({ timeout: 20_000 });
    await p.getByTestId('enquiry-tab-activity').click();
    await p.waitForTimeout(5_000);
    const failedShown = await activity(p).getByText("Couldn't load this card's history.").count();
    const skeleton = await activity(p).getByTestId('card-activity-skeleton').count();
    await snap(p, 'owner', 'activity-network-dropped', `Network dropped on the history call: ${failedShown ? 'error + Try again' : 'still the shimmer'} after 5 s`, { settle: false });
    notes.push(`Network dropped: error shown=${failedShown}, shimmer=${skeleton}, page errors=${JSON.stringify(errors)}`);
    if (!failedShown) {
      findings.push(
        `Medium: when the network drops during the history call (fetch rejects), the Activity tab keeps the shimmer forever with no error or Try again (shimmer still shown after 5 s; page errors: ${errors.length}); a server error is handled. Same pattern in "Show older" (setLoadingMore stays true). card-activity.tsx: the effect's async call and loadMore have no try/catch`,
      );
    }
    drop = false;
    check(`Network dropped on the history call: after 5 s ${failedShown ? 'the error with Try again shows' : 'the shimmer is still shown with no way to retry (finding)'}`);
    await p.context().close();
    // Kept as a real check, so the run shows it until it is fixed.
    expect(failedShown, 'error state when the network drops').toBe(1);
  });

  it('Spanish strings in the phone layout: chips, lines, footer and Show older fit (strings swapped in)', async () => {
    // The app's language is chosen at build time (NEXT_PUBLIC_APP_LOCALE),
    // so this run is English; the Spanish words are put into the same
    // elements to check the layout holds longer text.
    const t = createTranslator({ locale: 'es', messages: es as never, namespace: 'Boards.activity' as never }) as unknown as (
      key: string,
      values?: Record<string, string | number>,
    ) => string;
    const sample: Record<string, string> = {
      'created.whatsapp': t('lines.created.whatsapp'),
      stageMoved: t('lines.stageMoved', { from: 'Pago pendiente', to: 'Llamada agendada' }),
      won: t('lines.won'),
      lost: t('lines.lost'),
      lostBecause: t('lines.lostBecause', { reason: 'Demasiado caro' }),
      reopened: t('lines.reopened'),
      wonFrom: t('lines.wonFrom', { from: 'Respondió' }),
      lostBecauseFrom: t('lines.lostBecauseFrom', { reason: 'Demasiado caro', from: 'Nuevo' }),
      reopenedMoved: t('lines.reopenedMoved', { from: 'Perdido', to: 'Respondió' }),
      nameChanged: t('lines.nameChanged', { from: KAVYA, to: KAVYA2 }),
      phoneChanged: t('lines.phoneChanged', { from: '+919811600001', to: '+919811600009' }),
      tagAdded: t('lines.tagAdded', { tag: 'Hot lead' }),
      tagRemoved: t('lines.tagRemoved', { tag: 'VIP' }),
      noteAdded: t('lines.noteAdded'),
      noteEdited: t('lines.noteEdited'),
      noteDeleted: t('lines.noteDeleted'),
      clientCreated: t('lines.clientCreated', { package: '12-week Fat Loss' }),
      chatDay: t('lines.chatDay', { count: 2, by: 'person', name: 'Asha Owner' }),
    };
    const chips: Record<string, string> = Object.fromEntries(['all', 'stage', 'edit', 'note', 'call', 'message'].map((f) => [f, t(`filters.${f}`)]));
    const p = await newPage(people.viewer, { phone: true });
    await openOpportunityActivity(p, KAVYA2);
    const result = await p.evaluate(
      ({ sample, chips, footer, openChat, automation }) => {
        const root = document.querySelector('[data-testid="card-activity"]')!;
        for (const [f, label] of Object.entries(chips)) {
          const el = root.querySelector(`[data-testid="card-activity-filter-${f}"]`);
          if (el) el.textContent = label;
        }
        for (const li of Array.from(root.querySelectorAll('[data-testid="card-activity-line"]'))) {
          const msg = li.getAttribute('data-message') ?? '';
          const para = li.querySelector('p');
          if (!para || !sample[msg]) continue;
          const actor = para.querySelector('strong')?.textContent ?? '';
          para.innerHTML = '';
          const strong = document.createElement('strong');
          strong.className = 'font-semibold';
          strong.textContent = actor.startsWith('Automation:') ? automation : actor;
          para.append(strong, ` ${sample[msg]}`);
        }
        for (const a of Array.from(root.querySelectorAll('[data-testid="card-activity-open-chat"]'))) a.textContent = openChat;
        const paras = Array.from(root.querySelectorAll('p'));
        const foot = paras[paras.length - 1];
        if (foot) foot.textContent = footer;
        const over: string[] = [];
        for (const el of Array.from(root.querySelectorAll<HTMLElement>('p, button, a, h3'))) {
          if (el.scrollWidth > el.clientWidth + 1) over.push(`${el.tagName} "${(el.textContent ?? '').slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
        }
        const scroller = root.querySelector<HTMLElement>('div.overflow-y-auto:last-of-type') ?? (root as HTMLElement);
        return { over, wide: (root as HTMLElement).scrollWidth - (root as HTMLElement).clientWidth, list: scroller.scrollWidth - scroller.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth };
      },
      { sample, chips, footer: t('footer'), openChat: t('openChat'), automation: t('automation', { name: AUTOMATION }) },
    );
    notes.push(`Spanish swap on the phone: ${JSON.stringify(result)}`);
    await snap(p, 'viewer', 'phone-es-strings', 'Phone: Spanish strings swapped into the Activity tab (chips, lines, footer)');
    await activity(p).locator('div.overflow-y-auto').last().evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await snap(p, 'viewer', 'phone-es-strings-bottom', 'Phone: Spanish strings, scrolled to the footer');
    expect(result.over, 'no element overflows its box').toEqual([]);
    expect(result.wide).toBeLessThanOrEqual(1);
    expect(result.doc).toBeLessThanOrEqual(1);
    check(`Spanish strings in the phone layout (390px): chips (${Object.values(chips).join(', ')}), every line, Open chat and footer swapped in; nothing overflows its box and nothing scrolls sideways (the chip row scrolls on its own, as designed)`);
    await p.context().close();
  });
});

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    check(`Uncaught page errors in the run: ${pageErrors.length}`);
    expect(pageErrors).toEqual([]);
  });
});
