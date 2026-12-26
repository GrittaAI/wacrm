// A card dragged into an EMPTY stage on a board where another stage holds
// many cards, end to end in a real Chromium on the production build
// (fresh Postgres, local AWS fakes).
//
// The bug: every stage list stretches to the tallest column, so with 21
// cards in New the empty Replied list is very tall; the old drop rule
// (dnd-kit's closestCorners on every drop area) measured the card's own
// slot in New as nearer than Replied. The card hovered over Replied, its
// dashed placeholder stayed in New, and on release it snapped back with
// no toast and nothing saved. Now the stage is picked by where the
// pointer is (the keyboard: the card's centre), then the place inside it.
//
// One owner account. Opportunity: 21 enquiries in New, Replied / Call
// booked / Payment pending empty. A second board, "Personal training":
// 21 cards in Trial, Proposal sent empty. On each board a card is dropped
// in the empty stage with the mouse at the top of its list, with the
// mouse at the card's own height far down the list, and with the
// keyboard (Space, right arrow, Space); each time the placeholder is in
// the empty stage while the card is held, the drop is saved (database,
// activity log, toast on Opportunity) and still there after a reload.
//
// Every step saves a screenshot to e2e-screenshots/drag-empty-stage/
// with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/drag-empty-stage.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/drag-empty-stage');
const DESKTOP = { width: 1440, height: 900 };
const OWNER = 'Asha Owner';
// 21 first names, none inside another, so a card is found by its name.
const FIRST = [
  'Aarav', 'Bhavna', 'Chetan', 'Divya', 'Esha', 'Farhan', 'Gauri', 'Harsh', 'Ishita', 'Jatin', 'Kavya',
  'Lokesh', 'Mansi', 'Nikhil', 'Ojas', 'Pooja', 'Qasim', 'Ritika', 'Sameer', 'Tanvi', 'Uday',
];
const ENQUIRIES = FIRST.map((f) => `${f} Verma`);
const PLANS = FIRST.map((f) => `${f} 3-month plan`);
const STAGES = ['Trial', 'Proposal sent', 'Joined'];

let owner: Coach;
const sql = pgClient();
let browser: Browser;
let opportunityId = '';
let trainingId = '';
let o: Record<string, string> = {};
let t: Record<string, string> = {};
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Dragging a card into an empty stage next to a full one: browser test',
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

async function snap(p: Page, name: string, note: string, opts: { settle?: boolean } = {}) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-owner-${name}.png`;
  if (opts.settle !== false) await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${OWNER} (owner): ${note} |`);
  writeReport();
}

async function newPage(): Promise<Page> {
  const ctx = await browser.newContext({ viewport: DESKTOP, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    owner.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

type Board = 'opportunity-board' | 'pipeline-board';
const card = (p: Page, board: Board, name: string) => p.getByTestId(board).locator('[data-card-draggable]', { hasText: name }).first();
const mainButton = (p: Page, board: Board, name: string) => card(p, board, name).locator('[data-card-main]');
const stageList = (p: Page, stageId: string) => p.locator(`[data-card-stage-list="${stageId}"]`);
/** Cards shown in a stage list, by name or title, top to bottom. */
const shownIn = (p: Page, stageId: string) =>
  stageList(p, stageId)
    .locator('[data-card-id]')
    .evaluateAll((els) =>
      els.map((el) => {
        const open = el.querySelector('button[aria-label^="Open "]')?.getAttribute('aria-label');
        return open ? open.replace(/^Open /, '') : (el.querySelector('h4')?.textContent ?? '').trim();
      }),
    );
const heard = async (p: Page) => (await p.locator('[id^="DndLiveRegion"]').allTextContents()).join(' ');
const placeholderIn = (p: Page, stageId: string) => stageList(p, stageId).locator('[data-card-placeholder]').count();

async function dealOf(title: string) {
  return (await sql.query(`SELECT id, stage_id FROM deals WHERE account_id = $1 AND title = $2`, [owner.accountId, title])).rows[0] as {
    id: string;
    stage_id: string;
  };
}
async function auditFor(dealId: string, since: string) {
  const res = await sql.query(`SELECT action, changes FROM audit_log WHERE record_table = 'deals' AND record_id = $1 AND occurred_at >= $2 ORDER BY id`, [dealId, since]);
  return res.rows as { action: string; changes: Record<string, unknown> }[];
}
const dbNow = async () => (await sql.query(`SELECT clock_timestamp()::text AS t`)).rows[0].t as string;

/**
 * Every card back in the board's first stage, in list order (1024 apart),
 * open. The stage and the place are set apart: a stage change that keeps
 * the old place number puts the card at the top (076's trigger).
 */
async function reset(pipelineId: string, firstStage: string, titles: string[]) {
  await sql.query(`UPDATE deals SET stage_id = $2, status = 'open', closed_at = NULL WHERE pipeline_id = $1`, [pipelineId, firstStage]);
  for (const [i, title] of titles.entries()) {
    await sql.query(`UPDATE deals SET position = $3 WHERE pipeline_id = $1 AND title = $2`, [pipelineId, title, (i + 1) * 1024]);
  }
  const res = await sql.query(`SELECT title FROM deals WHERE stage_id = $1 ORDER BY position, created_at DESC, id`, [firstStage]);
  expect(res.rows.map((r) => r.title), 'test setup: every card in the first stage, in order').toEqual(titles);
}

/** Mouse: press a card (lower half, away from its name), move a little, then on to `to`; `during` runs while it is held. */
async function mouseDrag(p: Page, from: Locator, to: () => Promise<{ x: number; y: number }>, during?: () => Promise<void>) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const start = { x: a.x + a.width / 2, y: a.y + a.height * 0.7 };
  await p.mouse.move(start.x, start.y);
  await p.mouse.down();
  await p.mouse.move(start.x + 10, start.y, { steps: 3 });
  const end = await to();
  expect(end.y > 0 && end.y < DESKTOP.height, `drop point ${Math.round(end.y)} on screen`).toBe(true);
  await p.mouse.move(end.x, end.y, { steps: 24 });
  await p.waitForTimeout(400);
  if (during) await during();
  await p.mouse.up();
  await p.waitForTimeout(400);
}

async function openBoard(p: Page, board: Board, first: string) {
  await p.goto(board === 'opportunity-board' ? `${app()}/boards` : `${app()}/boards?board=${trainingId}`);
  await card(p, board, first).waitFor({ timeout: 20_000 });
  await settle(p);
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  owner = await createCoach(OWNER);
  const acct = owner.accountId;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);

  // Opportunity, made the way the app makes it: 21 WhatsApp enquiries in New.
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  const oRows = await sql.query(`SELECT id, stage_key FROM pipeline_stages WHERE pipeline_id = $1`, [opportunityId]);
  o = Object.fromEntries(oRows.rows.map((r) => [r.stage_key as string, r.id as string]));
  for (const [i, name] of ENQUIRIES.entries()) {
    const c = (
      await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [owner.id, acct, `+9198115${String(i).padStart(5, '0')}`, name])
    ).rows[0].id as string;
    const conv = await sql.query(
      `INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`,
      [owner.id, acct, c],
    );
    await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [
      conv.rows[0].id,
      `Hi, I am ${name}`,
    ]);
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
       VALUES ($1,$2,$3,$4,$5,$6,0,'open','INR')`,
      [owner.id, acct, c, opportunityId, o.new, name],
    );
    // A second board's card for the same person.
    if (i === 0) {
      trainingId = (
        await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Personal training', now() + interval '1 second') RETURNING id`, [owner.id, acct])
      ).rows[0].id as string;
      for (const [j, stage] of STAGES.entries()) {
        await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [trainingId, stage, j]);
      }
      const tRows = await sql.query(`SELECT id, name FROM pipeline_stages WHERE pipeline_id = $1`, [trainingId]);
      t = Object.fromEntries(tRows.rows.map((r) => [r.name as string, r.id as string]));
    }
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
       VALUES ($1,$2,$3,$4,$5,$6,4999,'open','INR')`,
      [owner.id, acct, c, trainingId, t.Trial, PLANS[i]],
    );
  }
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

interface Case {
  board: Board;
  label: string;
  pipelineId: () => string;
  first: () => string;
  empty: () => string;
  emptyName: string;
  firstName: string;
  titles: string[];
}
const CASES: Case[] = [
  {
    board: 'opportunity-board',
    label: 'Opportunity',
    pipelineId: () => opportunityId,
    first: () => o.new,
    empty: () => o.replied,
    emptyName: 'Replied',
    firstName: 'New',
    titles: ENQUIRIES,
  },
  {
    board: 'pipeline-board',
    label: 'Personal training',
    pipelineId: () => trainingId,
    first: () => t.Trial,
    empty: () => t['Proposal sent'],
    emptyName: 'Proposal sent',
    firstName: 'Trial',
    titles: PLANS,
  },
];

for (const c of CASES) {
  describe(`${c.label}: a card dropped in the empty ${c.emptyName} stage next to 21 cards in ${c.firstName}`, () => {
    /** What the drop must leave: the card alone in the empty stage, saved, logged, kept after a reload. */
    async function expectMoved(p: Page, title: string, since: string, how: string) {
      const deal = await dealOf(title);
      await expect.poll(async () => (await dealOf(title)).stage_id, { timeout: 15_000, message: `${how}: ${title} saved in ${c.emptyName}` }).toBe(c.empty());
      await expect.poll(() => shownIn(p, c.empty()), { timeout: 10_000 }).toEqual([title]);
      expect(await shownIn(p, c.first()), `${how}: ${title} left ${c.firstName} on screen`).not.toContain(title);
      if (c.board === 'opportunity-board') {
        await p.getByText(`Moved ${title} to ${c.emptyName}`).first().waitFor({ timeout: 10_000 });
      }
      const log = await auditFor(deal.id, since);
      expect(log.map((e) => e.action), `${how}: card history has the stage move`).toEqual(['update']);
      expect(log[0].changes.stage_id, `${how}: logged from ${c.firstName} to ${c.emptyName}`).toEqual([c.first(), c.empty()]);
    }

    async function expectKeptAfterReload(p: Page, title: string) {
      await p.reload();
      await card(p, c.board, title).waitFor({ timeout: 20_000 });
      await settle(p);
      await expect.poll(() => shownIn(p, c.empty()), { timeout: 10_000 }).toEqual([title]);
    }

    it('the empty stage list is as tall as the full column (the layout the bug needs)', async () => {
      await reset(c.pipelineId(), c.first(), c.titles);
      const p = await newPage();
      await openBoard(p, c.board, c.titles[0]);
      expect(await shownIn(p, c.first())).toEqual(c.titles);
      expect(await shownIn(p, c.empty())).toEqual([]);
      const full = (await stageList(p, c.first()).boundingBox())!;
      const empty = (await stageList(p, c.empty()).boundingBox())!;
      // As tall as the full stage's list, give or take a header line.
      expect(empty.height, `${c.emptyName}'s list stretches to ${c.firstName}'s height`).toBeGreaterThan(full.height - 40);
      expect(empty.height, 'a tall list (the layout where the drop used to fail)').toBeGreaterThan(1200);
      await snap(p, `${c.board}-before`, `${c.label}: 21 cards in ${c.firstName}, ${c.emptyName} empty (its list ${Math.round(empty.height)}px tall, as tall as ${c.firstName}'s)`);
      check(`${c.label}: 21 cards in ${c.firstName}; the empty ${c.emptyName} list is ${Math.round(empty.height)}px tall, the same as ${c.firstName}'s (${Math.round(full.height)}px), the layout where the drop used to fail`);
      await p.context().close();
    });

    it('mouse, dropped at the top of the empty list: moves, saves, stays after a reload', async () => {
      await reset(c.pipelineId(), c.first(), c.titles);
      const title = c.titles[2];
      const since = await dbNow();
      const p = await newPage();
      await openBoard(p, c.board, title);
      let mid = -1;
      let leftBehind = -1;
      await mouseDrag(
        p,
        card(p, c.board, title),
        async () => {
          const b = (await stageList(p, c.empty()).boundingBox())!;
          return { x: b.x + b.width / 2, y: Math.max(b.y, 0) + 40 };
        },
        async () => {
          mid = await placeholderIn(p, c.empty());
          leftBehind = await placeholderIn(p, c.first());
          await snap(p, `${c.board}-mouse-top-mid`, `${c.label}, mouse: ${title} held at the top of the empty ${c.emptyName}; its dashed placeholder is in ${c.emptyName}`, { settle: false });
        },
      );
      expect(mid, `while held over the top of ${c.emptyName}, the placeholder is there`).toBe(1);
      expect(leftBehind, `and not left in ${c.firstName}`).toBe(0);
      await expectMoved(p, title, since, 'mouse, top');
      await snap(p, `${c.board}-mouse-top-saved`, `${c.label}, mouse: dropped; ${title} is in ${c.emptyName}, saved${c.board === 'opportunity-board' ? `, toast "Moved ${title} to ${c.emptyName}"` : ''}`);
      await expectKeptAfterReload(p, title);
      await snap(p, `${c.board}-mouse-top-reloaded`, `${c.label}: after a reload ${title} is still in ${c.emptyName}`);
      check(`${c.label}, mouse: "${title}" (3rd of 21 in ${c.firstName}) held over the top of the empty ${c.emptyName} list shows its placeholder in ${c.emptyName} (none left in ${c.firstName}); the drop saves it in ${c.emptyName}${c.board === 'opportunity-board' ? ` with the toast "Moved ${title} to ${c.emptyName}"` : ''}, the card history logs the stage move ${c.firstName} → ${c.emptyName}, and a reload shows it there`);
      await p.context().close();
    });

    it('mouse, dropped far down the empty list at the card\'s own height: moves, saves, stays after a reload', async () => {
      await reset(c.pipelineId(), c.first(), c.titles);
      const title = c.titles[14];
      const since = await dbNow();
      const p = await newPage();
      await openBoard(p, c.board, title);
      let mid = -1;
      let leftBehind = -1;
      let offsetInList = 0;
      await mouseDrag(
        p,
        card(p, c.board, title),
        async () => {
          // Straight across: the card's own slot in the full stage is right
          // beside it, the empty list's top far above (off screen).
          const b = (await stageList(p, c.empty()).boundingBox())!;
          const from = (await card(p, c.board, title).boundingBox())!;
          const y = from.y + from.height / 2;
          offsetInList = y - b.y;
          return { x: b.x + b.width / 2, y };
        },
        async () => {
          mid = await placeholderIn(p, c.empty());
          leftBehind = await placeholderIn(p, c.first());
          await snap(p, `${c.board}-mouse-mid-mid`, `${c.label}, mouse: ${title} (15th card) held straight across in ${c.emptyName}, ${Math.round(offsetInList)}px down its list; the placeholder moved over`, { settle: false });
        },
      );
      expect(offsetInList, 'the drop point is far down the empty list').toBeGreaterThan(700);
      expect(mid, `while held mid-column over ${c.emptyName}, the placeholder is there`).toBe(1);
      expect(leftBehind, `and not left in ${c.firstName}`).toBe(0);
      await expectMoved(p, title, since, 'mouse, mid-column');
      await snap(p, `${c.board}-mouse-mid-saved`, `${c.label}, mouse: dropped mid-column; ${title} is in ${c.emptyName}, saved`);
      await expectKeptAfterReload(p, title);
      await snap(p, `${c.board}-mouse-mid-reloaded`, `${c.label}: after a reload ${title} is still in ${c.emptyName}`);
      check(`${c.label}, mouse: "${title}" (15th of 21) dragged straight across into the empty ${c.emptyName}, ${Math.round(offsetInList)}px down its list, shows its placeholder there; the drop saves it in ${c.emptyName} (logged ${c.firstName} → ${c.emptyName}) and a reload shows it there`);
      await p.context().close();
    });

    it('keyboard: Space, right arrow, Space moves a card into the empty stage and saves it', async () => {
      await reset(c.pipelineId(), c.first(), c.titles);
      const title = c.titles[7];
      const since = await dbNow();
      const p = await newPage();
      await openBoard(p, c.board, title);
      await mainButton(p, c.board, title).scrollIntoViewIfNeeded();
      await mainButton(p, c.board, title).focus();
      await p.keyboard.press('Space');
      await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`Picked up card ${title}.`);
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(500);
      await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`${title} is now in ${c.emptyName}, place 1 of 1.`);
      expect(await placeholderIn(p, c.empty()), `the placeholder is in ${c.emptyName} after the right arrow`).toBe(1);
      expect((await dealOf(title)).stage_id, 'nothing saved before the drop').toBe(c.first());
      await snap(p, `${c.board}-keyboard-moving`, `${c.label}, keyboard: ${title} picked up with Space and moved right into the empty ${c.emptyName}`, { settle: false });
      await p.keyboard.press('Space');
      await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`Dropped ${title} in ${c.emptyName}, place 1 of 1.`);
      await expectMoved(p, title, since, 'keyboard');
      await p.waitForTimeout(300);
      expect(await p.getByRole('dialog').count(), 'the drop opened nothing').toBe(0);
      await snap(p, `${c.board}-keyboard-saved`, `${c.label}, keyboard: Space dropped ${title} in ${c.emptyName}, saved`);
      await expectKeptAfterReload(p, title);
      await snap(p, `${c.board}-keyboard-reloaded`, `${c.label}: after a reload ${title} is still in ${c.emptyName}`);
      check(`${c.label}, keyboard: on "${title}" (8th of 21), Space picks it up, the right arrow takes it into the empty ${c.emptyName} ("${title} is now in ${c.emptyName}, place 1 of 1.", placeholder there, nothing saved yet), Space drops it ("Dropped ${title} in ${c.emptyName}, place 1 of 1."), saved and logged ${c.firstName} → ${c.emptyName}, nothing opened, and a reload shows it there`);
      await p.context().close();
    });

    it('a card still reorders inside the full stage', async () => {
      await reset(c.pipelineId(), c.first(), c.titles);
      const title = c.titles[3];
      const p = await newPage();
      await openBoard(p, c.board, title);
      // Both cards mid-screen, away from the edges where a held card
      // scrolls the page by itself.
      await card(p, c.board, c.titles[1]).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(300);
      await mouseDrag(p, card(p, c.board, title), async () => {
        const b = (await card(p, c.board, c.titles[1]).boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }, async () => {
        await snap(p, `${c.board}-reorder-mid`, `${c.label}, mouse: ${title} held over the 2nd card of ${c.firstName}; the cards below slide down`, { settle: false });
      });
      const want = [c.titles[0], title, ...c.titles.slice(1).filter((x) => x !== title)];
      await expect.poll(() => shownIn(p, c.first()), { timeout: 10_000 }).toEqual(want);
      await expect
        .poll(async () => (await sql.query(`SELECT title FROM deals WHERE stage_id = $1 ORDER BY position, created_at DESC, id`, [c.first()])).rows.map((r) => r.title), { timeout: 15_000 })
        .toEqual(want);
      expect(await shownIn(p, c.empty())).toEqual([]);
      await snap(p, `${c.board}-reorder-saved`, `${c.label}, mouse: ${title} dragged onto the 2nd card takes 2nd place in ${c.firstName}; ${c.emptyName} still empty`);
      check(`${c.label}, mouse: inside the full ${c.firstName}, "${title}" (4th) dropped on the 2nd card takes 2nd place, on screen and in the database; ${c.emptyName} stays empty`);
      await p.context().close();
    });
  });
}

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    expect(pageErrors).toEqual([]);
  });
});
