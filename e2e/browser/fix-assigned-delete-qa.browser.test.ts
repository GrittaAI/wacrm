// Assigned cards and contact delete (migration 079): the tester's own
// check, written apart from the coder's fix-assigned-delete.browser.test.ts.
// Real Chromium on the production build (fresh Postgres, local AWS fakes).
//
// Seeded team: Asha (owner), Ravi (agent A), Neha (agent B), Vik (viewer).
// Every card below is made by the owner, so the only tie an agent has to
// a card is deals.assigned_to (a profile id).
//   Opportunity board: "Meera Joshi" assigned to Ravi, "Nikhil Rao" to Neha.
//   Custom board "Personal training": "Kiran 3-month plan" (Ravi),
//     "Tara 6-month plan" (Neha), "Xena 12-week plan" (nobody).
//   WhatsApp enquiries (chat + Opportunity card, as the webhook makes
//     them): Zoya Khan (single delete), Yash Verma + Xena Paul (bulk
//     delete), Priya Control (stays).
//
// Checks:
//   Agent A  both boards show their assigned cards and not B's; opens,
//            moves with the Stage picker, edits value, drags (both boards);
//            Activity tab shows the moves; dashboard Sales counts them;
//            Contacts lists their cards' contacts only; phone too
//   Agent B  doesn't see A's cards (boards, Contacts search, data API
//            read / update / move / activity by id)
//   Viewer   sees every card; no Add card, no card menu, no drag, a
//            read-only form with no Save, no Make client
//   Owner    reassigns Kiran's card A -> B: B sees it, A doesn't
//   Owner    deletes Zoya (row menu) and Yash + Xena (bulk): cards stay,
//            card sheet / menu / form / Activity work with no chat link;
//            Inbox drops their chats; an old chat link doesn't crash
//   Sweep    laptop + phone, dark + light, shimmer (no loading words),
//            hand cursor, 44px phone taps (soft), no page errors, no
//            console errors, no 5xx from the API
//
// Screenshots: e2e-screenshots/fix-assigned-delete-qa/ with report.md.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/fix-assigned-delete-qa.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/fix-assigned-delete-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'agentA' | 'agentB' | 'viewer';
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  agentA: 'Ravi Agent',
  agentB: 'Neha Agent',
  viewer: 'Vik Viewer',
};
const STAGES = ['Trial', 'Proposal sent', 'Joined'];
const KIRAN = 'Kiran 3-month plan';
const KIRAN_CONTACT = 'Kiran Rao';
const TARA = 'Tara 6-month plan';
const TARA_CONTACT = 'Tara Singh';
const XENA_CARD = 'Xena 12-week plan';
const MEERA = 'Meera Joshi';
const NIKHIL = 'Nikhil Rao';
const OMAR = 'Omar Owneronly';
const ZOYA = 'Zoya Khan';
const YASH = 'Yash Verma';
const XENA = 'Xena Paul';
const PRIYA = 'Priya Control';

const people = {} as Record<Role, Coach>;
const profile = {} as Record<'agentA' | 'agentB', string>;
const sql = pgClient();
let browser: Browser;
let salesId = '';
let opportunityId = '';
let st: Record<string, string> = {};
let opp: Record<string, string> = {};
const deal: Record<string, string> = {};
const chat: Record<string, string> = {};
const contact: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const findings: string[] = [];
const notes: string[] = [];
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
const serverErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Assigned cards and contact delete (079): tester QA browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Findings (soft: recorded, not failed)',
      ...(findings.length ? findings.map((c) => `- ${c}`) : ['- none']),
      '',
      '## Notes',
      ...(notes.length ? notes.map((c) => `- ${c}`) : ['- none']),
      '',
      '## Screenshots',
      '| # | File | Page | What it shows |',
      '|---|---|---|---|',
      ...shots,
      '',
      `Uncaught page errors: ${pageErrors.length}`,
      ...pageErrors.slice(0, 30).map((e) => `- ${e}`),
      '',
      `Console errors: ${consoleErrors.length}`,
      ...consoleErrors.slice(0, 30).map((e) => `- ${e}`),
      '',
      `API responses 5xx: ${serverErrors.length}`,
      ...serverErrors.slice(0, 30).map((e) => `- ${e}`),
    ].join('\n') + '\n',
  );
}

function check(text: string) {
  checks.push(text);
  writeReport();
}
function finding(text: string) {
  findings.push(text);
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

async function snap(p: Page, who: Role, name: string, what: string, opts: { settle?: boolean } = {}) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  if (opts.settle !== false) await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${what} |`);
  writeReport();
}

async function newPage(who: Coach, opts: { phone?: boolean; scheme?: 'dark' | 'light' } = {}): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: opts.scheme ?? 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`));
    p.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`${who.name} ${p.url().replace(app(), '')}: ${m.text().slice(0, 300)}`);
    });
    p.on('response', (r) => {
      if (r.status() >= 500 && r.url().startsWith(app())) {
        serverErrors.push(`${who.name} ${r.request().method()} ${r.url().replace(app(), '')} -> ${r.status()} (${(r.request().postData() ?? '').slice(0, 160)})`);
      }
    });
  });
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

// Locators.
const pipelineBoard = (p: Page) => p.getByTestId('pipeline-board');
const oppBoard = (p: Page) => p.getByTestId('opportunity-board');
const boardCard = (p: Page, title: string) => pipelineBoard(p).locator('[data-card-id]', { hasText: title }).first();
const oppCard = (p: Page, title: string) => oppBoard(p).locator('[data-card-id]', { hasText: title }).first();
const stageList = (p: Page, stageId: string) => p.locator(`[data-card-stage-list="${stageId}"]`);
const dealForm = (p: Page) => p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });
const stagePicker = (p: Page) => dealForm(p).locator('select').filter({ has: p.locator('option', { hasText: 'Proposal sent' }) });
const sheet = (p: Page) => p.getByTestId('enquiry-detail');
const activityLines = (p: Page) => p.getByTestId('card-activity').getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  activityLines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()));
const contactRow = (p: Page, name: string) => p.getByRole('row', { name: new RegExp(name) });

/** The Activity tab finished loading (lines or the empty note) and didn't fail. */
async function activityLoaded(p: Page, where: string) {
  const box = p.getByTestId('card-activity');
  await box.getByTestId('card-activity-line').or(box.getByTestId('card-activity-empty')).or(box.getByText("Couldn't load this card's history.")).first().waitFor({ timeout: 15_000 });
  expect(await box.getByText("Couldn't load this card's history.").count(), `${where}: history failed to load`).toBe(0);
  const openChat = await box.getByTestId('card-activity-open-chat').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  return { lines: await lineTexts(p), openChat };
}

async function dealRow(id: string) {
  return (await sql.query(`SELECT stage_id, contact_id, conversation_id, pipeline_id, title, value, assigned_to, status FROM deals WHERE id = $1`, [id])).rows[0];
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

/** Closes the deal form with its own close button and waits for it to go. */
async function closeDealForm(p: Page) {
  // By the dialog itself: on the Activity tab the form's fields aren't mounted.
  const dialog = p.getByRole('dialog').filter({ hasText: 'Edit card' });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
}

async function openSalesBoard(p: Page, waitFor?: string) {
  await p.goto(`${app()}/boards?board=${salesId}`);
  await pipelineBoard(p).waitFor({ timeout: 20_000 });
  if (waitFor) await boardCard(p, waitFor).waitFor({ timeout: 20_000 });
  else await p.locator('[data-card-stage-list]').first().waitFor({ timeout: 20_000 });
  await settle(p);
}

async function openOpportunity(p: Page, waitFor: string) {
  await p.goto(`${app()}/boards`);
  await oppCard(p, waitFor).waitFor({ timeout: 20_000 });
  await settle(p);
}

/** Clickable things inside `root` whose cursor isn't the hand. */
async function notPointer(p: Page, root: string): Promise<string[]> {
  return p.evaluate((rootSel) => {
    const sel = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"]';
    const bad: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]') || el.closest('fieldset:disabled')) continue;
        // A draggable card's main button shows the grab hand on purpose.
        if (el.closest('[data-card-draggable]') && el.matches('[data-card-main], [data-card-main] *')) continue;
        const cursor = getComputedStyle(el).cursor;
        const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        if (cursor !== 'pointer') bad.push(`${el.tagName.toLowerCase()} "${label}": ${cursor}`);
      }
    }
    return bad;
  }, root);
}

/** Visible tap targets inside `root` smaller than 44px on a side. */
async function smallTargets(p: Page, root: string): Promise<string[]> {
  return p.evaluate(
    ([min, rootSel]) => {
      const sel = 'button, a[href], select, input, textarea, [role="button"], [role="tab"], [role="checkbox"]';
      const out: string[] = [];
      for (const scope of Array.from(document.querySelectorAll(rootSel as string))) {
        for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
          if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          if ((el as HTMLInputElement).type === 'hidden') continue;
          // The card's name button is covered by the whole card as its tap target.
          if (el.matches('[data-tap-cover]') && el.closest('[data-tap-surface]')) continue;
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

async function cursorCheck(p: Page, where: string, root: string) {
  const bad = await notPointer(p, root);
  if (bad.length) finding(`Hand cursor missing (${where}): ${bad.slice(0, 8).join('; ')}`);
  else check(`Hand cursor on every clickable item (${where})`);
}

async function tapCheck(p: Page, where: string, root: string) {
  const small = await smallTargets(p, root);
  if (small.length) finding(`Phone tap targets under ${TAP_MIN}px (${where}): ${small.slice(0, 10).join('; ')}`);
  else check(`Phone: every tap target is at least ${TAP_MIN}px (${where})`);
}

/** Slow the data API so the placeholders stay up, shoot them, check no loading words. */
async function shimmerShot(p: Page, who: Role, url: string, name: string, what: string) {
  await p.route('**/api/data**', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await p.goto(url);
  await p.waitForTimeout(600);
  const words = await p.evaluate(() => (document.querySelector('main')?.innerText ?? document.body.innerText).match(/loading|waking up|please wait/i)?.[0] ?? null);
  const shimmers = await p.locator('.skeleton-shimmer, [data-slot="skeleton"]').count();
  await snap(p, who, name, what, { settle: false });
  await p.unroute('**/api/data**');
  if (words) finding(`Loading words on screen while ${what}: "${words}"`);
  check(`${what}: ${shimmers} shimmer placeholder(s), ${words ? `loading words "${words}"` : 'no loading words'}`);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  const roleOf: Record<Exclude<Role, 'owner'>, string> = { agentA: 'agent', agentB: 'agent', viewer: 'viewer' };
  for (const r of ['agentA', 'agentB', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [people.owner.accountId, roleOf[r], people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  for (const r of ['agentA', 'agentB'] as const) {
    profile[r] = (await sql.query(`SELECT id FROM profiles WHERE user_id = $1`, [people[r].id])).rows[0].id as string;
    // The bug only shows when the two differ.
    expect(profile[r]).not.toBe(people[r].id);
  }
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  opp = Object.fromEntries(
    (await sql.query(`SELECT id, stage_key FROM pipeline_stages WHERE pipeline_id = $1`, [opportunityId])).rows.map((r) => [r.stage_key as string, r.id as string]),
  );

  salesId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Personal training', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  for (const [i, name] of STAGES.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [salesId, name, i]);
  }
  st = Object.fromEntries(
    (await sql.query(`SELECT id, name FROM pipeline_stages WHERE pipeline_id = $1`, [salesId])).rows.map((r) => [r.name as string, r.id as string]),
  );

  const addContact = async (key: string, name: string, phone: string) => {
    contact[key] = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [owner, acct, phone, name])).rows[0].id as string;
  };
  const addDeal = async (key: string, contactKey: string, pipeline: string, stage: string, title: string, value: number, assignee: string | null) => {
    deal[key] = (
      await sql.query(
        `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency, assigned_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'open','INR',$8) RETURNING id`,
        [owner, acct, contact[contactKey], pipeline, stage, title, value, assignee],
      )
    ).rows[0].id as string;
  };
  const enquiry = async (key: string, name: string, phone: string, text: string) => {
    await addContact(key, name, phone);
    chat[key] = (
      await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`, [owner, acct, contact[key]])
    ).rows[0].id as string;
    await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [chat[key], text]);
    deal[key] = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3) AS id`, [acct, contact[key], chat[key]])).rows[0].id as string;
    expect((await dealRow(deal[key])).conversation_id).toBe(chat[key]);
  };

  await addContact('kiran', KIRAN_CONTACT, '+919811791001');
  await addContact('tara', TARA_CONTACT, '+919811791002');
  await addContact('meera', MEERA, '+919811791003');
  await addContact('nikhil', NIKHIL, '+919811791004');
  await addContact('omar', OMAR, '+919811791005');
  await addDeal('kiran', 'kiran', salesId, st.Trial, KIRAN, 9999, profile.agentA);
  await addDeal('tara', 'tara', salesId, st.Trial, TARA, 19999, profile.agentB);
  await addDeal('meera', 'meera', opportunityId, opp.new, MEERA, 5000, profile.agentA);
  await addDeal('nikhil', 'nikhil', opportunityId, opp.new, NIKHIL, 8000, profile.agentB);

  await enquiry('zoya', ZOYA, '+919811791006', 'Hi, do you have a 6 AM batch?');
  await enquiry('yash', YASH, '+919811791007', 'What are your fees?');
  await enquiry('xena', XENA, '+919811791008', 'Is there a women-only batch?');
  await enquiry('priya', PRIYA, '+919811791009', 'Hello, I want to join');
  // Xena also has a card on the custom board (nobody assigned).
  await addDeal('xenaCard', 'xena', salesId, st['Proposal sent'], XENA_CARD, 7000, null);

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('agent A: cards assigned to them', () => {
  it('laptop, dark: Opportunity board shows their card only; drags it New -> Replied; the sheet and its Activity show the move', async () => {
    const p = await newPage(people.agentA);
    await shimmerShot(p, 'agentA', `${app()}/boards`, 'opportunity-shimmer', 'the Opportunity board loads (agent A)');
    await openOpportunity(p, MEERA);
    expect(await oppBoard(p).getByText(NIKHIL).count(), "Nikhil (agent B's) hidden").toBe(0);
    expect(await oppBoard(p).getByText(ZOYA).count(), "an unassigned owner's enquiry hidden").toBe(0);
    await expect.poll(() => stageList(p, opp.new).getByText(MEERA).count(), { timeout: 10_000 }).toBe(1);
    await expect(oppCard(p, MEERA).evaluate((el) => el.hasAttribute('data-card-draggable'))).resolves.toBe(true);
    await snap(p, 'agentA', 'opportunity-board', `Opportunity: ${MEERA} (assigned to Ravi) in New; ${NIKHIL} (Neha's) and the owner's enquiries not shown`);
    check(`Agent A, Opportunity board: sees "${MEERA}" (assigned to him by profile id), not "${NIKHIL}" (agent B's) or the owner's unassigned WhatsApp enquiries; the card is draggable`);
    await cursorCheck(p, 'agent A, Opportunity board', '[data-testid="opportunity-board"]');

    await dragCard(p, oppCard(p, MEERA), stageList(p, opp.replied));
    await expect.poll(async () => (await dealRow(deal.meera)).stage_id, { timeout: 15_000 }).toBe(opp.replied);
    await openOpportunity(p, MEERA);
    await expect.poll(() => stageList(p, opp.replied).getByText(MEERA).count(), { timeout: 15_000 }).toBe(1);
    await snap(p, 'agentA', 'opportunity-dragged', `Dragged: ${MEERA} now in Replied (after a reload)`);
    check(`Agent A dragged "${MEERA}" New -> Replied on the Opportunity board; saved, still there after a reload`);

    await p.getByRole('button', { name: `Open ${MEERA}`, exact: true }).click();
    await sheet(p).waitFor({ timeout: 15_000 });
    await snap(p, 'agentA', 'opportunity-sheet', `${MEERA}'s card sheet (no chat: "No WhatsApp chat with this person yet"; Make client offered)`);
    await cursorCheck(p, 'agent A, card sheet', '[data-testid="enquiry-detail"]');
    await p.getByTestId('enquiry-tab-activity').click();
    await activityLines(p).first().waitFor({ timeout: 15_000 });
    await expect.poll(async () => (await lineTexts(p)).some((t) => /moved the card from New to Replied/.test(t)), { timeout: 15_000 }).toBe(true);
    note(`Agent A, ${MEERA} Activity lines: ${(await lineTexts(p)).join(' | ')}`);
    await snap(p, 'agentA', 'opportunity-activity', `${MEERA} > Activity: "moved the card from New to Replied" by Ravi`);
    check(`Agent A opened his Opportunity card; the Activity tab shows his move New -> Replied`);
    await p.context().close();
  });

  it('laptop, light: custom board shows Kiran not Tara; opens it, Stage picker + value edit, drags on; Activity shows both moves', async () => {
    const p = await newPage(people.agentA, { scheme: 'light' });
    await openSalesBoard(p, KIRAN);
    expect(await pipelineBoard(p).getByText(TARA).count(), "Tara (agent B's) hidden").toBe(0);
    expect(await pipelineBoard(p).getByText(XENA_CARD).count(), 'the unassigned owner card hidden').toBe(0);
    await snap(p, 'agentA', 'custom-board-light', `Light mode, Personal training: only ${KIRAN} (assigned to Ravi) in Trial`);
    check(`Agent A, custom board: sees "${KIRAN}", not "${TARA}" (agent B's) or "${XENA_CARD}" (nobody's)`);
    await cursorCheck(p, 'agent A, custom board', '[data-testid="pipeline-board"]');

    await boardCard(p, KIRAN).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await expect.poll(() => stagePicker(p).inputValue(), { timeout: 10_000 }).toBe(st.Trial);
    await expect(dealForm(p).getByRole('button', { name: 'Save Changes' }).isEnabled()).resolves.toBe(true);
    await stagePicker(p).selectOption({ label: 'Proposal sent' });
    await dealForm(p).getByTestId('deal-value-input').fill('12000');
    await snap(p, 'agentA', 'custom-card-edit', `${KIRAN} open: Stage -> Proposal sent, value -> 12000`);
    await cursorCheck(p, 'agent A, deal form', '[role="dialog"]');
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.kiran)).stage_id, { timeout: 15_000 }).toBe(st['Proposal sent']);
    expect(Number((await dealRow(deal.kiran)).value)).toBe(12000);
    expect((await dealRow(deal.kiran)).assigned_to, 'still assigned to Ravi').toBe(profile.agentA);
    await dealForm(p).waitFor({ state: 'hidden', timeout: 15_000 });
    await expect.poll(() => stageList(p, st['Proposal sent']).getByText(KIRAN).count(), { timeout: 15_000 }).toBe(1);
    check(`Agent A saved "${KIRAN}": Trial -> Proposal sent and value 9,999 -> 12,000 (database), still assigned to him`);

    await dragCard(p, boardCard(p, KIRAN), stageList(p, st.Joined));
    await expect.poll(async () => (await dealRow(deal.kiran)).stage_id, { timeout: 15_000 }).toBe(st.Joined);
    await openSalesBoard(p, KIRAN);
    await expect.poll(() => stageList(p, st.Joined).getByText(KIRAN).count(), { timeout: 15_000 }).toBe(1);
    await snap(p, 'agentA', 'custom-dragged-light', `Light mode: ${KIRAN} dragged to Joined, ₹12,000 (after a reload)`);
    check(`Agent A dragged "${KIRAN}" Proposal sent -> Joined; saved, still there after a reload`);

    await boardCard(p, KIRAN).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
    await activityLines(p).first().waitFor({ timeout: 15_000 });
    await expect.poll(async () => (await lineTexts(p)).some((t) => /from Proposal sent to Joined/.test(t)), { timeout: 15_000 }).toBe(true);
    const texts = await lineTexts(p);
    note(`Agent A, ${KIRAN} Activity lines: ${texts.join(' | ')}`);
    expect(texts.some((t) => /from Trial to Proposal sent/.test(t)), 'the Stage picker move is in the history').toBe(true);
    await snap(p, 'agentA', 'custom-activity-light', `Light mode: ${KIRAN} > Activity: Trial -> Proposal sent (with the value change) and Proposal sent -> Joined`);
    check(`Agent A, ${KIRAN} Activity tab: both moves (Trial -> Proposal sent, Proposal sent -> Joined) listed`);
    await p.context().close();
  });

  it('laptop: dashboard Sales counts his assigned cards; Contacts lists their contacts and no others', async () => {
    const dash = await people.agentA.db.rpc('dashboard_overview', { p_days: 7, p_tz: 'Asia/Kolkata' });
    expect(dash.error).toBeNull();
    const sales = (dash.data as { sales: { openDeals: number; pipelineValue: number } }).sales;
    expect(Number(sales.openDeals), 'Meera + Kiran').toBe(2);
    expect(Number(sales.pipelineValue), '5,000 + 12,000').toBe(17000);

    const p = await newPage(people.agentA);
    await shimmerShot(p, 'agentA', `${app()}/dashboard`, 'dashboard-shimmer', 'the dashboard loads (agent A)');
    await p.goto(`${app()}/dashboard`);
    await p.getByTestId('sales-row').waitFor({ timeout: 20_000 });
    const tileNum = (id: string) => p.getByTestId(`sales-${id}`).locator('span.text-2xl').innerText();
    await expect.poll(() => tileNum('open-deals'), { timeout: 20_000 }).toBe('2');
    await expect.poll(() => tileNum('pipeline-value'), { timeout: 20_000 }).toBe('₹17,000');
    await p.getByTestId('sales-row').scrollIntoViewIfNeeded();
    await snap(p, 'agentA', 'dashboard', 'Dashboard Sales: Open deals 2, Pipeline value ₹17,000 (his two assigned cards)');
    check('Agent A dashboard: Open deals 2 and Pipeline value ₹17,000 = his two assigned cards (screen and dashboard_overview)');

    await p.goto(`${app()}/contacts`);
    await contactRow(p, KIRAN_CONTACT).waitFor({ timeout: 20_000 });
    await contactRow(p, MEERA).waitFor({ timeout: 20_000 });
    await settle(p);
    for (const hidden of [TARA_CONTACT, NIKHIL, OMAR, ZOYA, PRIYA]) {
      expect(await contactRow(p, hidden).count(), `${hidden} hidden from agent A`).toBe(0);
    }
    await snap(p, 'agentA', 'contacts', `Contacts: ${KIRAN_CONTACT} and ${MEERA} (his cards' contacts) only`);
    check(`Agent A, Contacts: lists ${KIRAN_CONTACT} and ${MEERA} (contacts of his assigned cards); not ${TARA_CONTACT}, ${NIKHIL}, ${OMAR}, ${ZOYA} or ${PRIYA}`);
    await p.context().close();
  });

  it('phone, dark: both boards, the card sheet and form on a 390px screen', async () => {
    const p = await newPage(people.agentA, { phone: true });
    await openOpportunity(p, MEERA);
    await oppCard(p, MEERA).scrollIntoViewIfNeeded();
    await snap(p, 'agentA', 'phone-opportunity', `Phone: Opportunity with ${MEERA} only`);
    await tapCheck(p, 'agent A, Opportunity card on a phone', '[data-testid="opportunity-board"] [data-card-id]');
    await p.getByRole('button', { name: `Open ${MEERA}`, exact: true }).tap();
    await sheet(p).waitFor({ timeout: 15_000 });
    await p.getByTestId('enquiry-tab-activity').tap();
    await activityLoaded(p, 'agent A phone, Meera');
    await snap(p, 'agentA', 'phone-opportunity-activity', `Phone: ${MEERA} > Activity`);
    await tapCheck(p, 'agent A, card sheet on a phone', '[data-testid="enquiry-detail"]');
    await p.keyboard.press('Escape');

    await openSalesBoard(p, KIRAN);
    expect(await pipelineBoard(p).getByText(TARA).count()).toBe(0);
    await boardCard(p, KIRAN).scrollIntoViewIfNeeded();
    await snap(p, 'agentA', 'phone-custom-board', `Phone: Personal training with ${KIRAN} only`);
    await boardCard(p, KIRAN).locator('button').first().tap();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await snap(p, 'agentA', 'phone-deal-form', `Phone: ${KIRAN}'s form`);
    await tapCheck(p, 'agent A, deal form on a phone', '[role="dialog"]');
    check('Agent A on a phone (390px): both boards show only his cards; the card sheet, its Activity tab and the deal form open');
    await p.context().close();
  });
});

describe("agent B: agent A's cards stay hidden", () => {
  it("boards, Contacts search and the data API by id don't reach A's cards", async () => {
    const p = await newPage(people.agentB);
    await openOpportunity(p, NIKHIL);
    expect(await oppBoard(p).getByText(MEERA).count()).toBe(0);
    await snap(p, 'agentB', 'opportunity', `Neha, Opportunity: ${NIKHIL} (hers), not ${MEERA} (Ravi's)`);
    await openSalesBoard(p, TARA);
    expect(await pipelineBoard(p).getByText(KIRAN).count()).toBe(0);
    await snap(p, 'agentB', 'custom-board', `Neha, Personal training: ${TARA} (hers), not ${KIRAN} (Ravi's)`);

    await p.goto(`${app()}/contacts`);
    await contactRow(p, TARA_CONTACT).waitFor({ timeout: 20_000 });
    const search = p.getByPlaceholder('Search by name, phone, or email...');
    await search.fill('Kiran');
    await expect.poll(() => contactRow(p, TARA_CONTACT).count(), { timeout: 15_000 }).toBe(0);
    await settle(p);
    expect(await contactRow(p, KIRAN_CONTACT).count(), 'Kiran not found by agent B').toBe(0);
    await snap(p, 'agentB', 'contacts-search-kiran', `Neha searches Contacts for "Kiran": nothing found`);
    await search.fill('Meera');
    await settle(p);
    await p.waitForTimeout(800);
    expect(await contactRow(p, MEERA).count(), 'Meera not found by agent B').toBe(0);
    check(`Agent B: boards show only her own cards (${NIKHIL}, ${TARA}); a Contacts search for "Kiran" / "Meera" finds nothing`);

    // By id, as a crafted link or request would.
    const db = people.agentB.db;
    const read = await db.from('deals').select('id, title').in('id', [deal.kiran, deal.meera]);
    expect(read.data ?? [], 'select by id').toEqual([]);
    await db.from('deals').update({ value: 1 }).eq('id', deal.kiran);
    expect(Number((await dealRow(deal.kiran)).value), 'update by id changed nothing').toBe(12000);
    const moved = await db.rpc('move_deal', { p_deal_id: deal.kiran, p_stage_id: st.Trial, p_before_id: null, p_after_id: null, p_lost_reason: null });
    expect(moved.error, 'move_deal refused').toBeTruthy();
    expect((await dealRow(deal.kiran)).stage_id, 'move_deal moved nothing').toBe(st.Joined);
    const hist = await db.rpc('card_activity', { p_deal_id: deal.kiran, p_filter: 'all', p_before_at: null, p_before_key: null, p_limit: 50, p_tz: 'Asia/Kolkata' });
    const histRows = Array.isArray(hist.data) ? hist.data : ((hist.data as { items?: unknown[] } | null)?.items ?? []);
    expect(hist.error || histRows.length === 0, 'card history refused or empty').toBeTruthy();
    note(`Agent B card_activity on Ravi's card: ${hist.error ? `error ${JSON.stringify(hist.error).slice(0, 160)}` : `data ${JSON.stringify(hist.data).slice(0, 160)}`}; move_deal: ${JSON.stringify(moved.error).slice(0, 160)}`);
    note('The app has no direct link to a single card (cards open only from the board), so the direct-link check is the data API by id above.');
    check(`Agent B by id: reading Ravi's two cards returns nothing; updating Kiran's value changes nothing; move_deal is refused; card history is ${hist.error ? 'refused' : 'empty'}`);
    await p.context().close();
  });
});

describe('viewer: sees every card, changes none', () => {
  it('laptop, light: both boards list every card with no Add card, menu or drag; the form is read-only', async () => {
    const p = await newPage(people.viewer, { scheme: 'light' });
    await openOpportunity(p, MEERA);
    for (const t of [NIKHIL, ZOYA, YASH, XENA, PRIYA]) await oppCard(p, t).waitFor({ timeout: 10_000 });
    expect(await p.getByTestId('opportunity-add-enquiry').count()).toBe(0);
    expect(await oppBoard(p).locator('[data-card-draggable]').count(), 'no draggable cards').toBe(0);
    expect(await p.getByRole('button', { name: /^Actions for / }).count(), 'no card menus').toBe(0);
    await snap(p, 'viewer', 'opportunity-light', 'Viewer, light: Opportunity shows every card; no Add card, no card menus, no drag');
    await p.getByRole('button', { name: `Open ${MEERA}`, exact: true }).click();
    await sheet(p).waitFor({ timeout: 15_000 });
    expect(await sheet(p).getByRole('button', { name: 'Make client' }).count(), 'no Make client').toBe(0);
    await p.getByTestId('enquiry-tab-activity').click();
    await activityLoaded(p, 'viewer, Meera');
    await snap(p, 'viewer', 'opportunity-sheet-light', `Viewer: ${MEERA}'s sheet, Activity readable, no Make client`);
    await p.keyboard.press('Escape');

    await openSalesBoard(p, KIRAN);
    for (const t of [TARA, XENA_CARD]) await boardCard(p, t).waitFor({ timeout: 10_000 });
    expect(await p.getByTestId('pipeline-add-deal').count()).toBe(0);
    expect(await p.getByTestId('pipeline-edit-board').count()).toBe(0);
    expect(await pipelineBoard(p).locator('[data-card-draggable]').count(), 'no draggable cards').toBe(0);
    await snap(p, 'viewer', 'custom-board-light', 'Viewer, light: Personal training shows all three cards; no Add card, Edit board or drag');
    await boardCard(p, KIRAN).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    expect(await dealForm(p).getByRole('button', { name: 'Save Changes' }).count(), 'no Save').toBe(0);
    await expect(dealForm(p).getByTestId('deal-value-input').isDisabled()).resolves.toBe(true);
    await expect(stagePicker(p).isDisabled()).resolves.toBe(true);
    await snap(p, 'viewer', 'custom-form-light', `Viewer: ${KIRAN}'s form read-only (fields greyed, no Save)`);
    check('Viewer: both boards show every card (assigned to A, B and nobody); no Add card / Edit board / card menu / drag; the form is read-only with no Save; no Make client; Activity readable');

    // Drag attempt: nothing moves.
    await closeDealForm(p);
    await openSalesBoard(p, TARA);
    await dragCard(p, boardCard(p, TARA), stageList(p, st.Joined));
    await p.waitForTimeout(800);
    expect((await dealRow(deal.tara)).stage_id, 'a viewer drag moves nothing').toBe(st.Trial);
    check('Viewer: a mouse drag of a card moves nothing');
    await p.context().close();
  });

  it('phone, dark: the board on a phone has no actions', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await openOpportunity(p, MEERA);
    expect(await p.getByTestId('opportunity-add-enquiry').count()).toBe(0);
    expect(await p.getByRole('button', { name: /^Actions for / }).count()).toBe(0);
    await snap(p, 'viewer', 'phone-opportunity', 'Viewer, phone: Opportunity, no Add card, no card menus');
    check('Viewer on a phone: no Add card and no card menus on the Opportunity board');
    await p.context().close();
  });
});

describe('owner: reassigns a card from agent A to agent B', () => {
  it('Assigned To -> Neha; then Neha sees it and Ravi does not', async () => {
    const p = await newPage(people.owner);
    await openSalesBoard(p, KIRAN);
    await boardCard(p, KIRAN).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    const assignee = dealForm(p).locator('select').filter({ has: p.locator(`option[value="${profile.agentB}"]`) });
    await expect.poll(() => assignee.inputValue(), { timeout: 10_000 }).toBe(profile.agentA);
    await assignee.selectOption(profile.agentB);
    await snap(p, 'owner', 'reassign', `Owner: ${KIRAN} Assigned To changed from Ravi to Neha`);
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.kiran)).assigned_to, { timeout: 15_000 }).toBe(profile.agentB);
    await p.context().close();

    const b = await newPage(people.agentB);
    await openSalesBoard(b, KIRAN);
    await boardCard(b, TARA).waitFor({ timeout: 10_000 });
    await snap(b, 'agentB', 'after-reassign', `Neha after the reassign: ${KIRAN} and ${TARA}`);
    await b.goto(`${app()}/contacts`);
    await contactRow(b, KIRAN_CONTACT).waitFor({ timeout: 20_000 });
    await b.context().close();

    const a = await newPage(people.agentA);
    await openSalesBoard(a);
    await a.waitForTimeout(1000);
    expect(await pipelineBoard(a).getByText(KIRAN).count(), 'Kiran gone for Ravi').toBe(0);
    await snap(a, 'agentA', 'after-reassign', `Ravi after the reassign: ${KIRAN} gone from his board`);
    await a.goto(`${app()}/contacts`);
    await contactRow(a, MEERA).waitFor({ timeout: 20_000 });
    await settle(a);
    expect(await contactRow(a, KIRAN_CONTACT).count(), 'Kiran Rao gone from his Contacts').toBe(0);
    await a.context().close();
    check(`Owner reassigned "${KIRAN}" Ravi -> Neha (database): Neha now sees the card and ${KIRAN_CONTACT} in Contacts; Ravi sees neither`);
  });
});

describe('owner: deletes contacts that came from WhatsApp enquiries', () => {
  it('single delete (row menu): Zoya goes; her card stays and opens cleanly with no chat link', async () => {
    const p = await newPage(people.owner);
    await openOpportunity(p, ZOYA);
    await p.goto(`${app()}/contacts`);
    const row = contactRow(p, ZOYA);
    await row.waitFor({ timeout: 20_000 });
    await row.locator('button[aria-haspopup="menu"]').click();
    await p.getByRole('menuitem', { name: 'Delete' }).click({ timeout: 5_000 });
    const confirm = p.getByRole('dialog').filter({ hasText: 'Delete Contact' });
    await confirm.waitFor({ timeout: 10_000 });
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await p.getByText('Contact deleted').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => contactRow(p, ZOYA).count(), { timeout: 15_000 }).toBe(0);
    expect(await p.getByText('Failed to delete contact').count()).toBe(0);
    await snap(p, 'owner', 'single-deleted', `Contacts: "Contact deleted", ${ZOYA} gone`);
    const card = await dealRow(deal.zoya);
    expect(card, 'card kept').toBeTruthy();
    expect(card.contact_id).toBeNull();
    expect(card.conversation_id).toBeNull();
    expect(card.pipeline_id).toBe(opportunityId);
    expect((await sql.query(`SELECT count(*)::int AS n FROM conversations WHERE id = $1`, [chat.zoya])).rows[0].n).toBe(0);
    check(`Owner deleted ${ZOYA} from the Contacts row menu: toast "Contact deleted"; contact and chat gone; card kept on Opportunity with no contact or chat link`);

    await openOpportunity(p, ZOYA);
    await snap(p, 'owner', 'opportunity-after-single', `Opportunity: ${ZOYA}'s card still in New`);
    await p.getByRole('button', { name: `Actions for ${ZOYA}` }).click();
    const menu = p.getByRole('menu');
    await menu.waitFor({ timeout: 5_000 });
    expect(await menu.getByRole('menuitem', { name: 'Open chat' }).count(), 'no Open chat').toBe(0);
    expect(await menu.getByRole('menuitem', { name: 'Make client' }).count(), 'no Make client').toBe(0);
    await expect(menu.getByText('Move to').isVisible()).resolves.toBe(true);
    await snap(p, 'owner', 'deleted-card-menu', `${ZOYA}'s card menu: no Open chat, no Make client; Move to and Mark as lost remain`);
    await cursorCheck(p, 'owner, card menu', '[role="menu"]');
    await p.keyboard.press('Escape');

    await p.getByRole('button', { name: `Open ${ZOYA}`, exact: true }).click();
    await sheet(p).waitFor({ timeout: 15_000 });
    await sheet(p).getByText('No WhatsApp chat with this person yet.').waitFor({ timeout: 10_000 });
    expect(await sheet(p).getByRole('link', { name: 'Open chat in Inbox' }).count(), 'no inbox link').toBe(0);
    expect(await sheet(p).getByRole('button', { name: 'Make client' }).count(), 'no Make client').toBe(0);
    await snap(p, 'owner', 'deleted-card-sheet', `${ZOYA}'s sheet: no chat, no Open chat in Inbox, no Make client`);
    await p.getByTestId('enquiry-tab-activity').click();
    const zAct = await activityLoaded(p, `${ZOYA} after delete`);
    note(`${ZOYA} (deleted contact) Activity lines: ${zAct.lines.join(' | ') || '(empty note)'}; open-chat links: ${zAct.openChat.join(', ') || 'none'}`);
    expect(zAct.openChat.filter((h) => h.includes(chat.zoya)), 'no link to the deleted chat').toEqual([]);
    await snap(p, 'owner', 'deleted-card-activity', `${ZOYA}'s sheet > Activity still opens`);
    check(`${ZOYA}'s card after the delete: menu hides Open chat / Make client; the sheet shows "No WhatsApp chat", no inbox link, no Make client; Activity opens`);
    await p.context().close();
  });

  it('bulk delete: Yash and Xena go; their cards stay (Opportunity and the custom board) and open cleanly', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/contacts`);
    await contactRow(p, YASH).waitFor({ timeout: 20_000 });
    await contactRow(p, XENA).waitFor({ timeout: 20_000 });
    await p.getByRole('checkbox', { name: `Select ${YASH}` }).click();
    await p.getByRole('checkbox', { name: `Select ${XENA}` }).click();
    await p.getByText('2 selected').waitFor({ timeout: 5_000 });
    await snap(p, 'owner', 'bulk-selected', `Contacts: ${YASH} and ${XENA} ticked, "2 selected", Delete selected`);
    await cursorCheck(p, 'owner, Contacts', 'main');
    await p.getByRole('button', { name: 'Delete selected' }).click();
    const confirm = p.getByRole('dialog').filter({ hasText: 'Delete Contacts' });
    await confirm.waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'bulk-confirm', 'Confirm: delete 2 selected contacts');
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await p.getByText('2 contacts deleted').first().waitFor({ timeout: 15_000 });
    expect(await p.getByText('Failed to delete contacts').count()).toBe(0);
    await expect.poll(() => contactRow(p, YASH).count(), { timeout: 15_000 }).toBe(0);
    expect(await contactRow(p, XENA).count()).toBe(0);
    await contactRow(p, PRIYA).waitFor({ timeout: 5_000 });
    await snap(p, 'owner', 'bulk-deleted', `"2 contacts deleted"; ${YASH} and ${XENA} gone, ${PRIYA} still there`);
    for (const k of ['yash', 'xena']) {
      const c = await dealRow(deal[k]);
      expect(c, `${k} card kept`).toBeTruthy();
      expect(c.contact_id).toBeNull();
      expect(c.conversation_id).toBeNull();
      expect((await sql.query(`SELECT count(*)::int AS n FROM conversations WHERE id = $1`, [chat[k]])).rows[0].n).toBe(0);
    }
    const xc = await dealRow(deal.xenaCard);
    expect(xc, 'custom-board card kept').toBeTruthy();
    expect(xc.contact_id).toBeNull();
    expect(xc.pipeline_id).toBe(salesId);
    check(`Owner bulk-deleted ${YASH} and ${XENA}: toast "2 contacts deleted"; contacts and chats gone; both Opportunity cards and "${XENA_CARD}" (custom board) kept with no contact / chat link`);

    await openOpportunity(p, YASH);
    await oppCard(p, XENA).waitFor({ timeout: 10_000 });
    await snap(p, 'owner', 'opportunity-after-bulk', `Opportunity: ${YASH}'s and ${XENA}'s cards still there`);
    await p.getByRole('button', { name: `Open ${XENA}`, exact: true }).click();
    await sheet(p).waitFor({ timeout: 15_000 });
    expect(await sheet(p).getByRole('link', { name: 'Open chat in Inbox' }).count()).toBe(0);
    await p.getByTestId('enquiry-tab-activity').click();
    const xAct = await activityLoaded(p, `${XENA} after bulk delete`);
    expect(xAct.openChat.filter((h) => h.includes(chat.xena)), 'no link to the deleted chat').toEqual([]);
    await p.keyboard.press('Escape');

    await openSalesBoard(p, XENA_CARD);
    await snap(p, 'owner', 'custom-after-bulk', `Personal training: "${XENA_CARD}" still in Proposal sent`);
    await boardCard(p, XENA_CARD).locator('button').first().click();
    await dealForm(p).waitFor({ timeout: 15_000 });
    await expect.poll(() => stagePicker(p).inputValue(), { timeout: 10_000 }).toBe(st['Proposal sent']);
    const saveEnabled = await dealForm(p).getByRole('button', { name: 'Save Changes' }).isEnabled();
    await snap(p, 'owner', 'custom-card-no-contact', `"${XENA_CARD}" form after its contact was deleted (Contact: none)`);
    if (!saveEnabled) {
      finding(
        `Low: "${XENA_CARD}" (custom board) after its contact was deleted: the form opens, but Save Changes is disabled until a new contact is picked (deal form needs a contact), so its value / stage / assignee can't be edited from the form; drag still moves it. Pre-existing rule, made more visible now that WhatsApp-enquiry contacts can be deleted.`,
      );
    }
    await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
    const cAct = await activityLoaded(p, XENA_CARD);
    note(`${XENA_CARD} (contact deleted) Activity lines: ${cAct.lines.join(' | ') || '(empty note)'}`);
    await snap(p, 'owner', 'custom-card-no-contact-activity', `"${XENA_CARD}" > Activity still opens`);
    await closeDealForm(p);

    // The card without a contact still moves (drag).
    await openSalesBoard(p, XENA_CARD);
    await dragCard(p, boardCard(p, XENA_CARD), stageList(p, st.Joined));
    await snap(p, 'owner', 'custom-card-no-contact-dragged', `"${XENA_CARD}" dropped on Joined`);
    await expect.poll(async () => (await dealRow(deal.xenaCard)).stage_id, { timeout: 15_000 }).toBe(st.Joined);
    check(`"${XENA_CARD}" (contact deleted): form and Activity open without errors (Save ${saveEnabled ? 'enabled' : 'disabled: needs a contact'}); dragging it to Joined saves`);
    await p.context().close();
  });

  it("inbox no longer lists the deleted contacts' chats; an old chat link doesn't crash", async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/inbox`);
    await p.getByText(PRIYA).first().waitFor({ timeout: 20_000 });
    await settle(p);
    for (const gone of [ZOYA, YASH, XENA]) {
      expect(await p.getByText(gone).count(), `${gone} not in the inbox`).toBe(0);
    }
    await snap(p, 'owner', 'inbox-after', `Inbox: only ${PRIYA}; the deleted contacts' chats are gone`);
    check(`Inbox (owner): lists ${PRIYA}; no chat for ${ZOYA}, ${YASH} or ${XENA}`);

    const before = pageErrors.length;
    await p.goto(`${app()}/inbox?c=${chat.zoya}`);
    await p.getByText(PRIYA).first().waitFor({ timeout: 20_000 });
    await settle(p);
    expect(pageErrors.length, 'no page error on an old chat link').toBe(before);
    expect(await p.getByText(ZOYA).count()).toBe(0);
    await snap(p, 'owner', 'inbox-old-link', `Inbox opened with ${ZOYA}'s old chat link: no crash, her chat not shown`);
    check(`Inbox opened with ${ZOYA}'s deleted chat link: no crash, nothing of hers shown`);
    await p.context().close();
  });

  it('phone, light: the kept cards and their sheet on a phone', async () => {
    const p = await newPage(people.owner, { phone: true, scheme: 'light' });
    await openOpportunity(p, ZOYA);
    await oppCard(p, ZOYA).scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'phone-opportunity-light', `Phone, light: ${ZOYA}'s card still on the board`);
    await p.getByRole('button', { name: `Open ${ZOYA}`, exact: true }).tap();
    await sheet(p).waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'phone-deleted-sheet-light', `Phone, light: ${ZOYA}'s sheet, no chat link, no Make client`);
    await tapCheck(p, 'owner, sheet of a card with a deleted contact, phone', '[data-testid="enquiry-detail"]');
    await p.keyboard.press('Escape');
    await p.goto(`${app()}/inbox`);
    await p.getByText(PRIYA).first().waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await p.getByText(ZOYA).count()).toBe(0);
    await snap(p, 'owner', 'phone-inbox-light', `Phone, light: Inbox with ${PRIYA} only`);
    check(`Phone (390px, light): ${ZOYA}'s kept card opens; the Inbox shows no deleted chats`);
    await p.context().close();
  });
});

describe('errors', () => {
  it('no uncaught page errors', () => {
    expect(pageErrors).toEqual([]);
  });
  it('no console errors', () => {
    expect(consoleErrors).toEqual([]);
  });
  it('no 5xx from the app', () => {
    expect(serverErrors).toEqual([]);
  });
});
