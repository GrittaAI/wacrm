// Two fixes (migration 079), end to end in a real Chromium on the
// production build (fresh Postgres, local AWS fakes).
//
// 1. A card assigned to an agent. deals.assigned_to holds the assignee's
//    profile id (the deal form picks a profile); before 079 the rules
//    compared it with the user id, so the agent never saw the card.
//    Here Ravi (an agent) has nothing else that ties him to Kiran: Kiran's
//    contact was made by the owner and has no chat, so the only reason he
//    sees "Kiran 3-month plan" is that it's assigned to him. Tara's card
//    is assigned to another agent (Neha) and stays hidden from him. On a
//    laptop he opens his card and moves it with the Stage picker, then
//    drags it on to the next stage; on a phone he opens it and moves it
//    back with the Stage picker. His dashboard counts the card.
// 2. Deleting a contact whose card came from a WhatsApp enquiry. Zoya
//    messaged on WhatsApp, the system opened her Opportunity card with
//    the chat linked (open_enquiry_for_contact, as the webhook does).
//    Before 079 the delete failed (the card still pointed at the chat).
//    The owner deletes her from Contacts: she's gone, her chat with her,
//    and her card stays on the Opportunity board without the chat link.
//
// Every step saves a screenshot to e2e-screenshots/fix-assigned-delete/
// with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/fix-assigned-delete.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/fix-assigned-delete');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

type Role = 'owner' | 'agent' | 'other';
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  agent: 'Ravi Agent',
  other: 'Neha Agent',
};
const STAGES = ['Trial', 'Proposal sent', 'Joined'];
const KIRAN = 'Kiran 3-month plan';
const TARA = 'Tara 6-month plan';
const ZOYA = 'Zoya Khan';

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let salesId = '';
let opportunityId = '';
let st: Record<string, string> = {};
let kiranDeal = '';
let zoyaContact = '';
let zoyaChat = '';
let zoyaDeal = '';
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Assigned cards and contact delete (migration 079): browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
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

async function snap(p: Page, who: Role, name: string, note: string) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${note} |`);
  writeReport();
}

async function newPage(who: Coach, opts: { phone?: boolean } = {}): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

// [data-card-id]: every card on a custom board.
const boardCard = (p: Page, title: string) => p.getByTestId('pipeline-board').locator('[data-card-id]', { hasText: title }).first();
const stageList = (p: Page, stageId: string) => p.locator(`[data-card-stage-list="${stageId}"]`);
const dealForm = (p: Page) => p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });
const stagePicker = (p: Page) => dealForm(p).locator('select').filter({ has: p.locator('option', { hasText: 'Proposal sent' }) });

async function dealRow(id: string) {
  return (await sql.query(`SELECT stage_id, contact_id, conversation_id, pipeline_id, title, assigned_to FROM deals WHERE id = $1`, [id])).rows[0];
}

/** Mouse: press a card, move a little, then drop it at the top of `target`. */
async function dragCard(p: Page, from: Locator, target: Locator) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const b = (await target.boundingBox())!;
  await p.mouse.move(a.x + a.width / 2, a.y + a.height * 0.7);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height * 0.7, { steps: 3 });
  await p.mouse.move(b.x + b.width / 2, b.y + 12, { steps: 24 });
  await p.waitForTimeout(400);
  await p.mouse.up();
  await p.waitForTimeout(400);
}

/** Opens the Sales board and waits for Kiran's card. */
async function openSalesBoard(p: Page) {
  await p.goto(`${app()}/boards?board=${salesId}`);
  await boardCard(p, KIRAN).waitFor({ timeout: 20_000 });
  await settle(p);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['agent', 'other'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role='agent' WHERE user_id=$2`, [people.owner.accountId, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  const profileOf = async (userId: string) =>
    (await sql.query(`SELECT id FROM profiles WHERE user_id = $1`, [userId])).rows[0].id as string;
  const raviProfile = await profileOf(people.agent.id);
  const nehaProfile = await profileOf(people.other.id);
  // The bug only shows when the two differ (they always do: profiles.id is its own uuid).
  expect(raviProfile).not.toBe(people.agent.id);
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;

  // A custom board with three stages.
  salesId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Personal training', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  for (const [i, name] of STAGES.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [salesId, name, i]);
  }
  const r = await sql.query(`SELECT id, name FROM pipeline_stages WHERE pipeline_id = $1`, [salesId]);
  st = Object.fromEntries(r.rows.map((row) => [row.name as string, row.id as string]));

  // Kiran: made by the owner, no chat; the card is assigned to Ravi (his
  // profile id, as the deal form saves it). Tara: assigned to Neha.
  const kiran = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811790001','Kiran Rao') RETURNING id`, [owner, acct])).rows[0].id as string;
  const tara = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811790002','Tara Singh') RETURNING id`, [owner, acct])).rows[0].id as string;
  kiranDeal = (
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency, assigned_to)
       VALUES ($1,$2,$3,$4,$5,$6,9999,'open','INR',$7) RETURNING id`,
      [owner, acct, kiran, salesId, st.Trial, KIRAN, raviProfile],
    )
  ).rows[0].id as string;
  await sql.query(
    `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency, assigned_to)
     VALUES ($1,$2,$3,$4,$5,$6,19999,'open','INR',$7)`,
    [owner, acct, tara, salesId, st.Trial, TARA, nehaProfile],
  );

  // Zoya: a WhatsApp enquiry, made the way the webhook makes it.
  zoyaContact = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811790003',$3) RETURNING id`, [owner, acct, ZOYA])).rows[0].id as string;
  zoyaChat = (
    await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`, [owner, acct, zoyaContact])
  ).rows[0].id as string;
  await sql.query(
    `INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text','Hi, do you have a 6 AM batch?','delivered')`,
    [zoyaChat],
  );
  zoyaDeal = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3) AS id`, [acct, zoyaContact, zoyaChat])).rows[0].id as string;
  expect(zoyaDeal, 'enquiry made for Zoya').toBeTruthy();
  expect((await dealRow(zoyaDeal)).conversation_id).toBe(zoyaChat);

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('agent: a card assigned to them', () => {
  it('laptop: sees only their card, opens it, moves it with the Stage picker, then drags it on', async () => {
    const p = await newPage(people.agent);
    await openSalesBoard(p);
    expect(await p.getByTestId('pipeline-board').getByText(TARA).count(), 'Tara (assigned to Neha) is hidden').toBe(0);
    await expect.poll(() => stageList(p, st.Trial).getByText(KIRAN).count(), { timeout: 10_000 }).toBe(1);
    await snap(p, 'agent', 'laptop-board', `Personal training board: ${KIRAN} (assigned to Ravi) in Trial; Tara's card (Neha's) not shown`);
    check(`Agent (laptop): the board shows "${KIRAN}", assigned to him by his profile id, and not "${TARA}" (assigned to another agent)`);

    await boardCard(p, KIRAN).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await expect.poll(() => stagePicker(p).inputValue(), { timeout: 10_000 }).toBe(st.Trial);
    await snap(p, 'agent', 'laptop-card-open', `${KIRAN} opened: the deal form, Stage = Trial, Assigned to = Ravi Agent`);
    await stagePicker(p).selectOption({ label: 'Proposal sent' });
    await snap(p, 'agent', 'laptop-stage-picked', 'Stage picker set to Proposal sent');
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(kiranDeal)).stage_id, { timeout: 15_000 }).toBe(st['Proposal sent']);
    await dealForm(p).waitFor({ state: 'hidden', timeout: 15_000 });
    await expect.poll(() => stageList(p, st['Proposal sent']).getByText(KIRAN).count(), { timeout: 15_000 }).toBe(1);
    await snap(p, 'agent', 'laptop-moved', `Saved: ${KIRAN} now in Proposal sent`);
    check('Agent (laptop): opened his card and moved it Trial → Proposal sent with the Stage picker; saved in the database');

    // A drag on the board (move_deal: the card's own rules decide).
    await dragCard(p, boardCard(p, KIRAN), stageList(p, st.Joined));
    await expect.poll(async () => (await dealRow(kiranDeal)).stage_id, { timeout: 15_000 }).toBe(st.Joined);
    await openSalesBoard(p);
    await expect.poll(() => stageList(p, st.Joined).getByText(KIRAN).count(), { timeout: 15_000 }).toBe(1);
    await snap(p, 'agent', 'laptop-dragged', `Dragged: ${KIRAN} now in Joined (after a reload)`);
    check('Agent (laptop): dragged his card Proposal sent → Joined; saved, still there after a reload');

    // His dashboard counts the card (dashboard_overview, through the app).
    const dash = await people.agent.db.rpc('dashboard_overview', { p_days: 7, p_tz: 'Asia/Kolkata' });
    expect(dash.error).toBeNull();
    const sales = (dash.data as { sales: { openDeals: number; pipelineValue: number } }).sales;
    expect(Number(sales.openDeals)).toBe(1);
    expect(Number(sales.pipelineValue)).toBe(9999);
    await p.goto(`${app()}/dashboard`);
    await settle(p);
    await snap(p, 'agent', 'laptop-dashboard', 'Dashboard: his open deals and pipeline value count his assigned card');
    check(`Agent: his dashboard counts the assigned card (open deals ${sales.openDeals}, pipeline value ${sales.pipelineValue})`);
    await p.context().close();
  });

  it('phone: opens the card and moves it back with the Stage picker', async () => {
    const p = await newPage(people.agent, { phone: true });
    await openSalesBoard(p);
    expect(await p.getByTestId('pipeline-board').getByText(TARA).count(), 'Tara (assigned to Neha) is hidden').toBe(0);
    await boardCard(p, KIRAN).scrollIntoViewIfNeeded();
    await snap(p, 'agent', 'phone-board', `Phone: the board with ${KIRAN} in Joined`);
    await boardCard(p, KIRAN).locator('button').first().tap();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await expect.poll(() => stagePicker(p).inputValue(), { timeout: 10_000 }).toBe(st.Joined);
    await snap(p, 'agent', 'phone-card-open', `Phone: ${KIRAN} opened, Stage = Joined`);
    await stagePicker(p).selectOption({ label: 'Trial' });
    await stagePicker(p).scrollIntoViewIfNeeded();
    await snap(p, 'agent', 'phone-stage-picked', 'Phone: Stage picker set to Trial');
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).tap();
    await expect.poll(async () => (await dealRow(kiranDeal)).stage_id, { timeout: 15_000 }).toBe(st.Trial);
    await dealForm(p).waitFor({ state: 'hidden', timeout: 15_000 });
    await expect.poll(() => stageList(p, st.Trial).getByText(KIRAN).count(), { timeout: 15_000 }).toBe(1);
    await boardCard(p, KIRAN).scrollIntoViewIfNeeded();
    await snap(p, 'agent', 'phone-moved', `Phone: saved, ${KIRAN} back in Trial`);
    check('Agent (phone, 390px): opened his card and moved it Joined → Trial with the Stage picker; saved in the database');
    await p.context().close();
  });

  it('the other agent sees her own card and not his', async () => {
    const p = await newPage(people.other);
    await p.goto(`${app()}/boards?board=${salesId}`);
    await boardCard(p, TARA).waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await p.getByTestId('pipeline-board').getByText(KIRAN).count()).toBe(0);
    await snap(p, 'other', 'laptop-board', `Neha: sees ${TARA} (hers), not ${KIRAN} (Ravi's)`);
    check(`Other agent: sees "${TARA}" (assigned to her), not "${KIRAN}"`);
    await p.context().close();
  });
});

describe('owner: deletes a contact that came from a WhatsApp enquiry', () => {
  it('laptop: the contact goes, the card stays on Opportunity without its chat', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Open ${ZOYA}`, exact: true }).waitFor({ timeout: 20_000 });
    await snap(p, 'owner', 'opportunity-before', `Opportunity board: ${ZOYA}'s card from WhatsApp, in New`);

    await p.goto(`${app()}/contacts`);
    const row = p.getByRole('row', { name: new RegExp(ZOYA) });
    await row.waitFor({ timeout: 20_000 });
    await snap(p, 'owner', 'contacts-before', `Contacts: ${ZOYA} listed`);
    await row.locator('button[aria-haspopup="menu"]').click();
    await p.getByRole('menuitem', { name: 'Delete' }).click({ timeout: 5_000 });
    const confirm = p.getByRole('dialog').filter({ hasText: 'Delete Contact' });
    await confirm.waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'contacts-confirm', `Confirm: "Are you sure you want to delete ${ZOYA}?"`);
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await p.getByText('Contact deleted').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => p.getByRole('row', { name: new RegExp(ZOYA) }).count(), { timeout: 15_000 }).toBe(0);
    await snap(p, 'owner', 'contacts-after', `Deleted: toast "Contact deleted", ${ZOYA} gone from the list`);

    expect((await sql.query(`SELECT count(*)::int AS n FROM contacts WHERE id = $1`, [zoyaContact])).rows[0].n).toBe(0);
    expect((await sql.query(`SELECT count(*)::int AS n FROM conversations WHERE id = $1`, [zoyaChat])).rows[0].n).toBe(0);
    const card = await dealRow(zoyaDeal);
    expect(card, 'the card stays').toBeTruthy();
    expect(card.conversation_id).toBeNull();
    expect(card.contact_id).toBeNull();
    expect(card.pipeline_id).toBe(opportunityId);
    check(`Owner deleted ${ZOYA} (a WhatsApp enquiry) from Contacts: toast "Contact deleted"; contact and chat gone; her card kept, on the Opportunity board, with no chat or contact link`);

    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Open ${ZOYA}`, exact: true }).waitFor({ timeout: 20_000 });
    await snap(p, 'owner', 'opportunity-after', `Opportunity board after the delete: ${ZOYA}'s card still there (named by its title)`);
    check(`Opportunity board after the delete still shows ${ZOYA}'s card`);
    await p.context().close();
  });

  it('phone: the card is still on the board', async () => {
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/boards`);
    const open = p.getByRole('button', { name: `Open ${ZOYA}`, exact: true });
    await open.waitFor({ timeout: 20_000 });
    await open.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'phone-opportunity-after', `Phone: ${ZOYA}'s card still on the Opportunity board`);
    check(`Phone (390px): ${ZOYA}'s card still on the Opportunity board after the delete`);
    await p.context().close();
  });

  it('no uncaught page errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
