// TESTER's QA pass on "a card dragged into an empty stage lands there"
// (claude/drag-empty-stage), as real users in a real Chromium on the
// production build (fresh Postgres, local AWS fakes).
//
// Soft checks: every check is recorded as PASS / FAIL in report.md with
// its screenshot, and the run itself only fails on a broken setup, so one
// finding never hides the rest.
//
// One account: owner, admin, agent, viewer.
//   Opportunity: 21 enquiries in New, 2 in Call booked, Replied / Payment
//   pending / Won / Lost empty. 15 of the New chats (and Zoya in Call
//   booked) are the agent's.
//   "Sales deals" (9 stages, wider than a 1440px screen so it scrolls
//   sideways): 21 in Lead, 2 in Proposal, 1 in Active, the rest empty.
//   15 Lead deals are assigned to the agent.
//
// Screenshots + report.md: e2e-screenshots/drag-empty-stage-qa/
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/drag-empty-stage-qa.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/drag-empty-stage-qa');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;
type Role = 'owner' | 'admin' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = { owner: 'Asha Owner', admin: 'Arun Admin', agent: 'Gita Agent', viewer: 'Vik Viewer' };
const FIRST = [
  'Aarav', 'Bhavna', 'Chetan', 'Divya', 'Esha', 'Farhan', 'Gauri', 'Harsh', 'Ishita', 'Jatin', 'Kavya',
  'Lokesh', 'Mansi', 'Nikhil', 'Ojas', 'Pooja', 'Qasim', 'Ritika', 'Sameer', 'Tanvi', 'Uday',
];
const ENQ = FIRST.map((f) => `${f} Verma`);
const ENQ_CALL = ['Zoya Khan', 'Yash Gupta'];
const PLANS = FIRST.map((f) => `${f} 3-month plan`);
const PLAN_PROPOSAL = ['Zoya annual plan', 'Yash annual plan'];
const PLAN_ACTIVE = ['Wasim yearly plan'];
const SALES = ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Contract', 'Onboarding', 'Kickoff', 'Active', 'Closed'];
const OPP_KEYS = ['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost'];

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let oppId = '';
let salesId = '';
let o: Record<string, string> = {};
let s: Record<string, string> = {};
const app = () => inject('e2e').app;

// ---------------------------------------------------------------- report
const shots: string[] = [];
const checks: string[] = [];
const notes: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
let lastShot = '';
let passCount = 0;
let failCount = 0;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# QA: dragging a card into an empty stage (tester run)',
      '',
      `PASS ${passCount} · FAIL ${failCount}`,
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Notes',
      ...notes.map((n) => `- ${n}`),
      '',
      '## Screenshots',
      '| # | File | Page | What it shows |',
      '|---|---|---|---|',
      ...shots,
      '',
      `Uncaught page errors: ${pageErrors.length}`,
      ...pageErrors.slice(0, 30).map((e) => `- ${e}`),
    ].join('\n') + '\n',
  );
}

/** A soft check: recorded, never thrown. */
function soft(ok: boolean, label: string, detail = ''): boolean {
  if (ok) passCount += 1;
  else failCount += 1;
  checks.push(`${ok ? 'PASS' : '**FAIL**'} ${label}${detail ? ` (${detail})` : ''}${lastShot ? ` [${lastShot}]` : ''}`);
  writeReport();
  return ok;
}
function note(text: string) {
  notes.push(text);
  writeReport();
}
/** Runs a scenario; anything it throws becomes a FAIL line, not a red run. */
async function scenario(name: string, fn: () => Promise<void>) {
  lastShot = '';
  try {
    await fn();
  } catch (e) {
    soft(false, `${name}: stopped early`, String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeout = 10_000): Promise<T> {
  const end = Date.now() + timeout;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await sleep(250);
    v = await fn();
  }
  return v;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function settle(p: Page) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(500);
}
async function snap(p: Page, who: Role, name: string, what: string, opts: { settle?: boolean } = {}) {
  const n = (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  if (opts.settle !== false) await settle(p);
  await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' }).catch(() => {});
  lastShot = file;
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${what} |`);
  writeReport();
}

async function newPage(who: Role, opts: { phone?: boolean } = {}): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: opts.phone ? PHONE : DESKTOP,
    colorScheme: 'dark',
    timezoneId: 'Asia/Kolkata',
    isMobile: !!opts.phone,
    hasTouch: !!opts.phone,
    deviceScaleFactor: opts.phone ? 2 : 1,
  });
  ctx.on('page', (pg) => pg.on('pageerror', (e) => pageErrors.push(`${who} ${pg.url()}: ${e.message}`)));
  await ctx.addCookies(
    people[who].cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

// ---------------------------------------------------------------- board helpers
type Board = 'opportunity-board' | 'pipeline-board';
const card = (p: Page, b: Board, name: string) => p.getByTestId(b).locator('[data-card-draggable]', { hasText: name }).first();
const mainButton = (p: Page, b: Board, name: string) => card(p, b, name).locator('[data-card-main]');
const column = (p: Page, b: Board, stageId: string) => p.getByTestId(b).locator(`[data-column-id="${stageId}"]`);
const stageList = (p: Page, stageId: string) => p.locator(`[data-card-stage-list="${stageId}"]`);
const scroller = (p: Page, b: Board) => p.getByTestId(b).locator('[data-board-scroll]').first();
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

async function deal(title: string) {
  return (await sql.query(`SELECT id, stage_id, status FROM deals WHERE account_id = $1 AND title = $2`, [people.owner.accountId, title])).rows[0] as {
    id: string;
    stage_id: string;
    status: string;
  };
}
async function savedIn(stageId: string): Promise<string[]> {
  return (await sql.query(`SELECT title FROM deals WHERE stage_id = $1 ORDER BY position, created_at DESC, id`, [stageId])).rows.map((r) => r.title as string);
}
async function stageMoves(dealId: string, since: string) {
  const r = await sql.query(`SELECT changes FROM audit_log WHERE record_table = 'deals' AND record_id = $1 AND occurred_at >= $2 ORDER BY id`, [dealId, since]);
  return r.rows.map((x) => (x.changes as Record<string, unknown>).stage_id).filter(Boolean) as string[][];
}
const dbNow = async () => (await sql.query(`SELECT clock_timestamp()::text AS t`)).rows[0].t as string;
async function savedOrder(pipelineId: string) {
  return (await sql.query(`SELECT coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position, name`, [pipelineId])).rows.map((r) => r.k as string);
}
async function resetColumns() {
  await sql.query(`UPDATE pipeline_stages SET position = array_position($2::text[], stage_key) - 1 WHERE pipeline_id = $1`, [oppId, OPP_KEYS]);
  await sql.query(`UPDATE pipeline_stages SET position = array_position($2::text[], name) - 1 WHERE pipeline_id = $1`, [salesId, SALES]);
}

/** Puts each listed card in its stage, in that order (1024 apart), open. Stage and place set apart (076's trigger). */
async function layout(pipelineId: string, stages: Record<string, string[]>) {
  await sql.query(`UPDATE deals SET status = 'open', closed_at = NULL, lost_reason = NULL WHERE pipeline_id = $1`, [pipelineId]);
  for (const [stageId, titles] of Object.entries(stages)) {
    for (const [i, title] of titles.entries()) {
      await sql.query(`UPDATE deals SET stage_id = $2 WHERE pipeline_id = $1 AND title = $3`, [pipelineId, stageId, title]);
      await sql.query(`UPDATE deals SET position = $3 WHERE pipeline_id = $1 AND title = $2`, [pipelineId, title, (i + 1) * 1024]);
    }
  }
}
const resetOpp = () => layout(oppId, { [o.new]: ENQ, [o.call_booked]: ENQ_CALL });
const resetSales = () => layout(salesId, { [s.Lead]: PLANS, [s.Proposal]: PLAN_PROPOSAL, [s.Active]: PLAN_ACTIVE });

async function openBoard(p: Page, b: Board, waitFor: string) {
  await p.goto(b === 'opportunity-board' ? `${app()}/boards` : `${app()}/boards?board=${salesId}`);
  await p.getByTestId(b).getByText(waitFor).first().waitFor({ timeout: 20_000 });
  await settle(p);
}

type Point = { x: number; y: number };
/** Mouse: press the card (lower part, away from its name), nudge, go to `to()`, run `during`, release. */
async function mouseDrag(p: Page, from: Locator, to: () => Promise<Point>, during?: () => Promise<void>, opts: { scroll?: boolean } = {}) {
  if (opts.scroll !== false) await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const start = { x: a.x + a.width / 2, y: a.y + a.height * 0.7 };
  await p.mouse.move(start.x, start.y);
  await p.mouse.down();
  await p.mouse.move(start.x + 10, start.y, { steps: 3 });
  const end = await to();
  await p.mouse.move(end.x, end.y, { steps: 24 });
  await p.waitForTimeout(400);
  if (during) await during();
  await p.mouse.up();
  await p.waitForTimeout(500);
  return end;
}

/** Touch through Chrome's input pipeline (touchstart/move/end, as a finger). */
async function touchScreen(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x: Math.round(x), y: Math.round(y!) }] });
  return { start: (x: number, y: number) => send('touchStart', x, y), move: (x: number, y: number) => send('touchMove', x, y), end: () => send('touchEnd') };
}

async function cursorOf(l: Locator) {
  return l.evaluate((el) => getComputedStyle(el).cursor).catch(() => 'n/a');
}

/** Every visible control smaller than a fingertip (same rules as boards.browser.test.ts). */
async function smallTargets(p: Page): Promise<string[]> {
  return p.evaluate((min) => {
    const sel =
      'button, a[href], select, summary, textarea, input:not([type="hidden"]), [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"]';
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
      let r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) continue;
      const label = el.closest('label');
      if (label && el.matches('input, [role="checkbox"], [role="switch"], [role="radio"]')) {
        const lr = label.getBoundingClientRect();
        if (lr.height > r.height) r = lr;
      }
      const after = getComputedStyle(el, '::after');
      if (after.content !== 'none' && after.position === 'absolute' && style.position !== 'static') {
        const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);
        const left = Math.min(r.left, r.left + px(after.left));
        const top = Math.min(r.top, r.top + px(after.top));
        const right = Math.max(r.right, r.left + px(after.left) + px(after.width));
        const bottom = Math.max(r.bottom, r.top + px(after.top) + px(after.height));
        r = new DOMRect(left, top, right - left, bottom - top);
      }
      const surface = el.hasAttribute('data-tap-cover') ? el.closest('[data-tap-surface]') : null;
      if (surface) r = surface.getBoundingClientRect();
      let faded = false;
      for (let a: HTMLElement | null = el; a; a = a.parentElement) if (Number(getComputedStyle(a).opacity) === 0) faded = true;
      if (faded) continue;
      if (el.tagName === 'A' && el.parentElement && /^(P|SPAN|LI)$/.test(el.parentElement.tagName) && (el.parentElement.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 15) continue;
      if (r.bottom < 0 || r.right < 0 || r.left > innerWidth || r.top > innerHeight) continue;
      if (Math.round(r.height) < min || Math.round(r.width) < min) {
        const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('role') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  }, TAP_MIN);
}

/**
 * A point mid-screen on an EMPTY stage's list (not a card, button or title),
 * where a coach grabs a tall empty column. Mid-screen, so neither the press
 * nor the drop sits in the page's auto-scroll bands at the top and bottom.
 */
async function midSpot(p: Page, stageId: string): Promise<Point | null> {
  return stageList(p, stageId).evaluate((l) => {
    const b = l.getBoundingClientRect();
    const y = Math.max(b.top + 40, 480);
    const x = b.left + b.width / 2;
    if (y > 650 || y > b.bottom) return null;
    const el = document.elementFromPoint(x, y);
    const col = l.closest('[data-column-id]');
    if (!el || el.closest('[data-column-id]') !== col) return null;
    if (el.closest('[data-card-draggable], button, a[href], input, select, textarea, h2, h3, header')) return null;
    return { x: Math.round(x), y: Math.round(y) };
  });
}
async function columnDrag(p: Page, from: Point, to: Point, during?: () => Promise<void>) {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(from.x + 12, from.y + 2, { steps: 3 });
  await p.mouse.move(to.x, to.y, { steps: 16 });
  await p.waitForTimeout(300);
  if (during) await during();
  await p.mouse.up();
}

// ---------------------------------------------------------------- setup
beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id = $1, account_role = $2 WHERE user_id = $3`, [people.owner.accountId, r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  const agentProfile = (await sql.query(`SELECT id FROM profiles WHERE user_id = $1`, [people.agent.id])).rows[0].id as string;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);

  oppId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  o = Object.fromEntries((await sql.query(`SELECT id, stage_key FROM pipeline_stages WHERE pipeline_id = $1`, [oppId])).rows.map((r) => [r.stage_key, r.id]));
  salesId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Sales deals', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  for (const [i, name] of SALES.entries()) await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [salesId, name, i]);
  s = Object.fromEntries((await sql.query(`SELECT id, name FROM pipeline_stages WHERE pipeline_id = $1`, [salesId])).rows.map((r) => [r.name, r.id]));

  const all = [...ENQ, ...ENQ_CALL, 'Wasim Ali'];
  for (const [i, name] of all.entries()) {
    const agentsChat = i < 15 || name === 'Zoya Khan';
    const c = (
      await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [owner, acct, `+9198226${String(i).padStart(5, '0')}`, name])
    ).rows[0].id as string;
    const conv = await sql.query(
      `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
      [owner, acct, c, agentsChat ? people.agent.id : null],
    );
    await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [
      conv.rows[0].id,
      `Hi, I am ${name}`,
    ]);
    if (name !== 'Wasim Ali') {
      await sql.query(
        `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency) VALUES ($1,$2,$3,$4,$5,$6,0,'open','INR')`,
        [owner, acct, c, oppId, i < 21 ? o.new : o.call_booked, name],
      );
    }
    const plan = i < 21 ? PLANS[i] : name === 'Zoya Khan' ? PLAN_PROPOSAL[0] : name === 'Yash Gupta' ? PLAN_PROPOSAL[1] : PLAN_ACTIVE[0];
    const stage = i < 21 ? s.Lead : name === 'Wasim Ali' ? s.Active : s.Proposal;
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency, assigned_to) VALUES ($1,$2,$3,$4,$5,$6,4999,'open','INR',$7)`,
      [owner, acct, c, salesId, stage, plan, i < 15 ? agentProfile : null],
    );
  }
  await resetOpp();
  await resetSales();
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  note(`Run summary: ${passCount} checks passed, ${failCount} failed, ${pageErrors.length} uncaught page errors.`);
  writeReport();
  await browser?.close();
  await sql.end();
});

// ---------------------------------------------------------------- the two boards, owner, desktop
interface Case {
  b: Board;
  label: string;
  pipelineId: () => string;
  reset: () => Promise<void>;
  long: () => string;
  longName: string;
  empty: () => string;
  emptyName: string;
  full2: () => string;
  full2Name: string;
  titles: string[];
  full2Titles: string[];
}
const CASES: Case[] = [
  {
    b: 'opportunity-board',
    label: 'Opportunity',
    pipelineId: () => oppId,
    reset: resetOpp,
    long: () => o.new,
    longName: 'New',
    empty: () => o.replied,
    emptyName: 'Replied',
    full2: () => o.call_booked,
    full2Name: 'Call booked',
    titles: ENQ,
    full2Titles: ENQ_CALL,
  },
  {
    b: 'pipeline-board',
    label: 'Sales deals',
    pipelineId: () => salesId,
    reset: resetSales,
    long: () => s.Lead,
    longName: 'Lead',
    empty: () => s.Qualified,
    emptyName: 'Qualified',
    full2: () => s.Proposal,
    full2Name: 'Proposal',
    titles: PLANS,
    full2Titles: PLAN_PROPOSAL,
  },
];

for (const c of CASES) {
  describe(`${c.label}, owner, laptop: long ${c.longName} (21) into empty ${c.emptyName}`, () => {
    /** Saved in the empty stage, shown there alone, gone from the long stage, logged; optionally kept after a reload. */
    async function verifyMoved(p: Page, title: string, since: string, how: string, reload: boolean) {
      const d = await deal(title);
      const saved = await until(async () => (await deal(title)).stage_id, (v) => v === c.empty(), 12_000);
      soft(saved === c.empty(), `${c.label}, ${how}: "${title}" saved in ${c.emptyName}`, saved === c.empty() ? '' : `still in stage ${saved === c.long() ? c.longName : saved}`);
      const shown = await until(() => shownIn(p, c.empty()), (v) => same(v, [title]), 8_000);
      soft(same(shown, [title]), `${c.label}, ${how}: ${c.emptyName} shows only "${title}"`, `shows ${JSON.stringify(shown)}`);
      soft(!(await shownIn(p, c.long())).includes(title), `${c.label}, ${how}: "${title}" left ${c.longName} on screen`);
      if (c.b === 'opportunity-board') {
        const toast = await p.getByText(`Moved ${title} to ${c.emptyName}`).first().waitFor({ timeout: 8_000 }).then(() => true, () => false);
        soft(toast, `${c.label}, ${how}: toast "Moved ${title} to ${c.emptyName}"`);
      }
      const moves = await until(() => stageMoves(d.id, since), (v) => v.length > 0, 8_000);
      soft(same(moves, [[c.long(), c.empty()]]), `${c.label}, ${how}: audit log has one stage move ${c.longName} → ${c.emptyName}`, `${moves.length} move(s)`);
      if (reload) {
        await p.reload();
        await p.getByTestId(c.b).getByText(title).first().waitFor({ timeout: 20_000 });
        await settle(p);
        const after = await until(() => shownIn(p, c.empty()), (v) => same(v, [title]), 8_000);
        soft(same(after, [title]), `${c.label}, ${how}: after a reload "${title}" is still in ${c.emptyName}`, JSON.stringify(after));
      }
    }

    /** Drag `title` with the mouse to the point `at()` returns; checks the placeholder while held, then the save. */
    async function mouseCase(key: string, how: string, title: string, at: (p: Page) => Promise<Point>, reload: boolean, prepare?: (p: Page) => Promise<void>) {
      await scenario(`${c.label}, ${how}`, async () => {
        await c.reset();
        const since = await dbNow();
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        if (prepare) await prepare(p);
        let mid = -1;
        let behind = -1;
        let pt: Point = { x: 0, y: 0 };
        await mouseDrag(
          p,
          card(p, c.b, title),
          async () => (pt = await at(p)),
          async () => {
            mid = await placeholderIn(p, c.empty());
            behind = await placeholderIn(p, c.long());
            await snap(p, 'owner', `${c.b}-${key}-held`, `${c.label}: "${title}" held, ${how} (pointer ${Math.round(pt.x)},${Math.round(pt.y)})`, { settle: false });
          },
          { scroll: !prepare },
        );
        soft(pt.y > 0 && pt.y < DESKTOP.height, `${c.label}, ${how}: drop point on screen`, `y=${Math.round(pt.y)}`);
        soft(mid === 1 && behind === 0, `${c.label}, ${how}: while held the dashed placeholder is in ${c.emptyName}, none left in ${c.longName}`, `in ${c.emptyName}: ${mid}, in ${c.longName}: ${behind}`);
        await snap(p, 'owner', `${c.b}-${key}-dropped`, `${c.label}: dropped ${how}`);
        await verifyMoved(p, title, since, how, reload);
        if (reload) await snap(p, 'owner', `${c.b}-${key}-reloaded`, `${c.label}: after a reload, "${title}" still in ${c.emptyName}`);
        await p.context().close();
      });
    }

    it('layout: the empty list is as tall as the long one; cursors on cards', async () => {
      await scenario(`${c.label}, layout`, async () => {
        await c.reset();
        const p = await newPage('owner');
        await openBoard(p, c.b, c.titles[0]);
        const full = (await stageList(p, c.long()).boundingBox())!;
        const empty = (await stageList(p, c.empty()).boundingBox())!;
        await snap(p, 'owner', `${c.b}-before`, `${c.label}: 21 in ${c.longName}, ${c.emptyName} empty (${Math.round(empty.height)}px tall list)`);
        soft(empty.height > 1200 && empty.height > full.height - 40, `${c.label}: empty ${c.emptyName} list stretches to the long column (the layout the bug needs)`, `${Math.round(empty.height)}px vs ${Math.round(full.height)}px`);
        const cardCursor = await cursorOf(card(p, c.b, c.titles[0]));
        const buttonCursor = await cursorOf(mainButton(p, c.b, c.titles[0]));
        note(`${c.label}, owner: card cursor "${cardCursor}", the card's main button cursor "${buttonCursor}"`);
        soft(['grab', 'pointer'].includes(cardCursor) && ['grab', 'pointer'].includes(buttonCursor), `${c.label}, owner: draggable cards show a hand cursor (grab or pointer)`, `card ${cardCursor}, button ${buttonCursor}`);
        const emptyHint = await stageList(p, c.empty()).innerText();
        note(`${c.label}: empty ${c.emptyName} shows "${emptyHint.trim()}"`);
        await p.context().close();
      });
    }, 120_000);

    it('mouse: dropped at the top of the empty list', async () => {
      await mouseCase('top', 'mouse, top of the empty list', c.titles[2], async (p) => {
        const b = (await stageList(p, c.empty()).boundingBox())!;
        return { x: b.x + b.width / 2, y: Math.max(b.y, 0) + 40 };
      }, true);
    }, 120_000);

    it('mouse: dropped in the middle of the empty list', async () => {
      const title = c.titles[10];
      await mouseCase('middle', 'mouse, middle of the empty list', title, async (p) => {
        const b = (await stageList(p, c.empty()).boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }, true, async (p) => {
        await card(p, c.b, title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(400);
      });
    }, 120_000);

    it('mouse: dropped at the bottom of the empty list', async () => {
      const title = c.titles[20];
      await mouseCase('bottom', 'mouse, bottom of the empty list', title, async (p) => {
        const b = (await stageList(p, c.empty()).boundingBox())!;
        return { x: b.x + b.width / 2, y: Math.min(b.y + b.height - 30, DESKTOP.height - 120) };
      }, true, async (p) => {
        await card(p, c.b, title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(400);
      });
    }, 120_000);

    it("mouse: dropped on the empty stage's header", async () => {
      await mouseCase('header', "mouse, on the empty stage's header", c.titles[1], async (p) => {
        const col = (await column(p, c.b, c.empty()).boundingBox())!;
        const head = (await column(p, c.b, c.empty()).locator(c.b === 'opportunity-board' ? 'h2' : 'h3').first().boundingBox())!;
        return { x: col.x + col.width / 2, y: head.y + head.height / 2 };
      }, false);
    }, 120_000);

    it('keyboard: Space, right arrow, Space into the empty stage', async () => {
      await scenario(`${c.label}, keyboard`, async () => {
        await c.reset();
        const title = c.titles[6];
        const since = await dbNow();
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        await mainButton(p, c.b, title).scrollIntoViewIfNeeded();
        await mainButton(p, c.b, title).focus();
        await p.keyboard.press('Space');
        const picked = await until(() => heard(p), (v) => v.includes(`Picked up card ${title}.`), 5_000);
        soft(picked.includes(`Picked up card ${title}.`), `${c.label}, keyboard: Space picks up "${title}"`);
        await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(500);
        const over = await until(() => heard(p), (v) => v.includes(`is now in ${c.emptyName}`), 5_000);
        soft(over.includes(`${title} is now in ${c.emptyName}, place 1 of 1.`), `${c.label}, keyboard: right arrow announces "${title} is now in ${c.emptyName}, place 1 of 1."`);
        soft((await placeholderIn(p, c.empty())) === 1, `${c.label}, keyboard: placeholder in ${c.emptyName}`);
        await snap(p, 'owner', `${c.b}-keyboard-held`, `${c.label}, keyboard: "${title}" moved right into empty ${c.emptyName}`, { settle: false });
        await p.keyboard.press('Space');
        const dropped = await until(() => heard(p), (v) => v.includes(`Dropped ${title}`), 5_000);
        soft(dropped.includes(`Dropped ${title} in ${c.emptyName}, place 1 of 1.`), `${c.label}, keyboard: Space drops it ("Dropped ${title} in ${c.emptyName}, place 1 of 1.")`);
        await verifyMoved(p, title, since, 'keyboard', true);
        await snap(p, 'owner', `${c.b}-keyboard-reloaded`, `${c.label}, keyboard: after a reload "${title}" in ${c.emptyName}`);
        await p.context().close();
      });
    }, 120_000);

    it('card history (Activity tab) shows the move into the empty stage', async () => {
      await scenario(`${c.label}, card history`, async () => {
        await c.reset();
        const title = c.titles[4];
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        await mouseDrag(p, card(p, c.b, title), async () => {
          const b = (await stageList(p, c.empty()).boundingBox())!;
          return { x: b.x + b.width / 2, y: Math.max(b.y, 0) + 60 };
        });
        await until(async () => (await deal(title)).stage_id, (v) => v === c.empty(), 12_000);
        await settle(p);
        if (c.b === 'opportunity-board') {
          await p.getByRole('button', { name: `Open ${title}`, exact: true }).click({ timeout: 15_000 });
          await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
          await p.getByTestId('enquiry-tab-activity').click();
        } else {
          await card(p, c.b, title).locator('button').first().click();
          await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
        }
        const lines = p.getByTestId('card-activity-line');
        await lines.first().waitFor({ timeout: 15_000 }).catch(() => {});
        const texts = await lines.allInnerTexts();
        const want = `moved the card from ${c.longName} to ${c.emptyName}`;
        await snap(p, 'owner', `${c.b}-history`, `${c.label}: "${title}" Activity tab after the drop into ${c.emptyName}`);
        soft(texts.some((t) => t.replace(/\s+/g, ' ').includes(want)), `${c.label}: card history shows "${NAMES.owner} … ${want}"`, texts.map((t) => t.replace(/\s+/g, ' ')).join(' | ').slice(0, 300));
        await p.context().close();
      });
    }, 120_000);

    it('mouse: between two non-empty stages, onto the second card', async () => {
      await scenario(`${c.label}, long → non-empty stage`, async () => {
        await c.reset();
        const title = c.titles[1];
        const since = await dbNow();
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        // Both cards mid-screen, away from the top and bottom edges where a
        // held card scrolls the page by itself.
        await card(p, c.b, title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(300);
        const target = (await card(p, c.b, c.full2Titles[1]).boundingBox())!;
        soft(target.y > 120 && target.y + target.height < DESKTOP.height - 120, `${c.label}: test setup, "${c.full2Titles[1]}" mid-screen before the drag`, `y ${Math.round(target.y)}`);
        await mouseDrag(p, card(p, c.b, title), async () => {
          const b = (await card(p, c.b, c.full2Titles[1]).boundingBox())!;
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }, async () => {
          await snap(p, 'owner', `${c.b}-to-full2-held`, `${c.label}: "${title}" held over "${c.full2Titles[1]}" in ${c.full2Name}`, { settle: false });
        }, { scroll: false });
        const saved = await until(() => savedIn(c.full2()), (v) => v.includes(title), 12_000);
        soft(saved.includes(title), `${c.label}: "${title}" dropped on ${c.full2Name}'s 2nd card is saved in ${c.full2Name}`, JSON.stringify(saved));
        const shown = await until(() => shownIn(p, c.full2()), (v) => same(v, saved), 8_000);
        soft(same(shown, saved), `${c.label}: ${c.full2Name} shows the same order as saved`, JSON.stringify(shown));
        note(`${c.label}: after dropping "${title}" on "${c.full2Titles[1]}", ${c.full2Name} is ${JSON.stringify(saved)}`);
        soft(saved.indexOf(title) === 1, `${c.label}: it takes the 2nd card's place (where it was dropped, not the top)`, `place ${saved.indexOf(title) + 1}`);
        soft(same(await stageMoves((await deal(title)).id, since), [[c.long(), c.full2()]]), `${c.label}: audit log has the move ${c.longName} → ${c.full2Name}`);
        soft(same(await shownIn(p, c.empty()), []), `${c.label}: ${c.emptyName} still empty`);
        await snap(p, 'owner', `${c.b}-to-full2-saved`, `${c.label}: "${title}" in ${c.full2Name}`);
        await p.context().close();
      });
    }, 120_000);

    it('mouse: reorder inside the long stage', async () => {
      await scenario(`${c.label}, reorder`, async () => {
        await c.reset();
        const title = c.titles[5];
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        // The 5th card centred: the 4th above and the 6th below both mid-screen.
        await card(p, c.b, c.titles[4]).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(300);
        const from = (await card(p, c.b, title).boundingBox())!;
        soft(from.y + from.height * 0.7 < DESKTOP.height - 150, `${c.label}: test setup, the 6th card's press point mid-screen`, `y ${Math.round(from.y + from.height * 0.7)}`);
        await mouseDrag(p, card(p, c.b, title), async () => {
          const b = (await card(p, c.b, c.titles[3]).boundingBox())!;
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }, async () => {
          await snap(p, 'owner', `${c.b}-reorder-held`, `${c.label}: "${title}" (6th) held over the 4th card of ${c.longName}`, { settle: false });
        }, { scroll: false });
        const want = [...c.titles.slice(0, 3), title, ...c.titles.slice(3).filter((x) => x !== title)];
        const saved = await until(() => savedIn(c.long()), (v) => same(v, want), 12_000);
        soft(same(saved, want), `${c.label}: reorder inside ${c.longName}: "${title}" (6th) dropped on the 4th card is saved in 4th place`, `saved place ${saved.indexOf(title) + 1}`);
        soft(same(await shownIn(p, c.long()), saved), `${c.label}: reorder: screen order equals saved order`);
        soft(same(await shownIn(p, c.empty()), []), `${c.label}: reorder: ${c.emptyName} still empty`);
        await snap(p, 'owner', `${c.b}-reorder-saved`, `${c.label}: "${title}" 3rd in ${c.longName}`);
        await p.context().close();
      });
    }, 120_000);

    it('mouse: dropped in the gap between two columns goes to the nearer one', async () => {
      await scenario(`${c.label}, gap between columns`, async () => {
        for (const side of ['left', 'right'] as const) {
          await c.reset();
          const title = c.titles[side === 'left' ? 7 : 8];
          const p = await newPage('owner');
          await openBoard(p, c.b, title);
          let pt: Point = { x: 0, y: 0 };
          await mouseDrag(p, card(p, c.b, title), async () => {
            const a = (await column(p, c.b, c.empty()).boundingBox())!;
            const b = (await column(p, c.b, c.full2()).boundingBox())!;
            const mid = (a.x + a.width + b.x) / 2;
            const from = (await card(p, c.b, title).boundingBox())!;
            return (pt = { x: mid + (side === 'left' ? -3 : 3), y: Math.min(from.y + from.height / 2, 500) });
          }, async () => {
            await snap(p, 'owner', `${c.b}-gap-${side}-held`, `${c.label}: "${title}" held in the gap between ${c.emptyName} and ${c.full2Name}, ${side === 'left' ? `nearer ${c.emptyName}` : `nearer ${c.full2Name}`} (x=${Math.round(pt.x)})`, { settle: false });
          });
          const want = side === 'left' ? c.empty() : c.full2();
          const wantName = side === 'left' ? c.emptyName : c.full2Name;
          const got = await until(async () => (await deal(title)).stage_id, (v) => v === want, 10_000);
          const gotName = got === c.long() ? c.longName : got === c.empty() ? c.emptyName : got === c.full2() ? c.full2Name : got;
          soft(got === want, `${c.label}: dropped in the column gap nearer ${wantName}: lands in ${wantName}`, `landed in ${gotName}`);
          await snap(p, 'owner', `${c.b}-gap-${side}-saved`, `${c.label}: after the gap drop "${title}" is in ${gotName}`);
          await p.context().close();
        }
      });
    }, 150_000);

    it('mouse: Escape while held over the empty stage puts the card back', async () => {
      await scenario(`${c.label}, Escape`, async () => {
        await c.reset();
        const title = c.titles[11];
        const since = await dbNow();
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        await card(p, c.b, title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(300);
        const a = (await card(p, c.b, title).boundingBox())!;
        const y = a.y + a.height * 0.7;
        await p.mouse.move(a.x + a.width / 2, y);
        await p.mouse.down();
        await p.mouse.move(a.x + a.width / 2 + 10, y, { steps: 3 });
        const l = (await stageList(p, c.empty()).boundingBox())!;
        await p.mouse.move(l.x + l.width / 2, y, { steps: 20 });
        await p.waitForTimeout(400);
        const held = await placeholderIn(p, c.empty());
        await p.keyboard.press('Escape');
        await p.waitForTimeout(400);
        await p.mouse.up();
        await p.waitForTimeout(1200);
        soft(held === 1, `${c.label}, Escape: before Escape the placeholder was in ${c.emptyName}`, `placeholders there: ${held}`);
        const d = await deal(title);
        soft(d.stage_id === c.long() && same(await savedIn(c.long()), c.titles), `${c.label}, Escape: the card stays in ${c.longName} at its place, nothing saved`);
        soft(same(await shownIn(p, c.empty()), []) && same(await shownIn(p, c.long()), c.titles), `${c.label}, Escape: the screen shows it back in its place`);
        soft((await stageMoves(d.id, since)).length === 0, `${c.label}, Escape: nothing in the card history`);
        await snap(p, 'owner', `${c.b}-escape-after`, `${c.label}: Escape pressed while "${title}" was held over ${c.emptyName}; it is back in ${c.longName}`);
        await p.context().close();
      });
    }, 120_000);

    it('mouse: released outside the board (over the menu) moves nothing', async () => {
      await scenario(`${c.label}, outside the board`, async () => {
        await c.reset();
        const title = c.titles[9];
        const p = await newPage('owner');
        await openBoard(p, c.b, title);
        await card(p, c.b, title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(300);
        const side = await p.locator('aside[aria-label="Primary"]').boundingBox();
        await mouseDrag(p, card(p, c.b, title), async () => ({ x: side ? side.x + side.width / 2 : 100, y: 450 }), async () => {
          await snap(p, 'owner', `${c.b}-outside-held`, `${c.label}: "${title}" held over the left menu, outside the board`, { settle: false });
        }, { scroll: false });
        await p.waitForTimeout(1200);
        const d = await deal(title);
        const order = await savedIn(c.long());
        soft(d.stage_id === c.long() && same(order, c.titles), `${c.label}: released over the menu, outside the board, the card stays in ${c.longName} at its place`, `stage ${d.stage_id === c.long() ? c.longName : d.stage_id}, place ${order.indexOf(title) + 1} of ${order.length}`);
        await snap(p, 'owner', `${c.b}-outside-after`, `${c.label}: after releasing outside the board`);
        await p.context().close();
      });
    }, 120_000);
  });
}

// ---------------------------------------------------------------- last stages, sideways scroll
describe('last stage, sideways scroll', () => {
  it('Opportunity: a New card dropped into the empty last stage (Lost) asks why, then is saved there', async () => {
    await scenario('Opportunity, last stage Lost', async () => {
      await resetOpp();
      const title = ENQ[12];
      const since = await dbNow();
      const p = await newPage('owner');
      await openBoard(p, 'opportunity-board', title);
      const sw = await scroller(p, 'opportunity-board').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
      note(`Opportunity at 1440px: board scrollWidth ${sw.sw}, visible ${sw.cw} (${sw.sw > sw.cw + 2 ? 'scrolls sideways' : 'all six columns fit, no sideways scroll'})`);
      await card(p, 'opportunity-board', title).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(300);
      await mouseDrag(p, card(p, 'opportunity-board', title), async () => {
        const b = (await stageList(p, o.lost).boundingBox())!;
        const from = (await card(p, 'opportunity-board', title).boundingBox())!;
        return { x: b.x + b.width / 2, y: from.y + from.height / 2 };
      }, async () => {
        soft((await placeholderIn(p, o.lost)) === 1, 'Opportunity: while held over the empty Lost, the placeholder is there');
        await snap(p, 'owner', 'opp-lost-held', `Opportunity: "${title}" held mid-column over the empty last stage Lost`, { settle: false });
      }, { scroll: false });
      const ask = p.getByRole('dialog').filter({ hasText: `Why didn't ${title} sign up?` });
      const asked = await ask.waitFor({ timeout: 10_000 }).then(() => true, () => false);
      soft(asked, `Opportunity: dropping into empty Lost asks "Why didn't ${title} sign up?"`);
      if (asked) {
        await ask.getByRole('radio', { name: 'Stopped replying' }).click();
        await snap(p, 'owner', 'opp-lost-reason', 'Opportunity: reason asked, "Stopped replying" picked');
        await ask.getByRole('button', { name: 'Mark as lost' }).click();
      }
      const d = await until(() => deal(title), (v) => v.stage_id === o.lost, 12_000);
      soft(d.stage_id === o.lost && d.status === 'lost', 'Opportunity: saved in Lost with status lost', `${d.status}`);
      soft(same(await until(() => shownIn(p, o.lost), (v) => v.includes(title), 8_000), [title]), 'Opportunity: Lost shows the card');
      soft(same(await stageMoves(d.id, since), [[o.new, o.lost]]), 'Opportunity: audit log has New → Lost');
      await snap(p, 'owner', 'opp-lost-saved', `Opportunity: "${title}" in Lost`);
      await p.context().close();
    });
  }, 120_000);

  it('Sales deals: board scrolled sideways by hand, a card dragged into the empty last stage (Closed)', async () => {
    await scenario('Sales deals, scrolled, last stage', async () => {
      await resetSales();
      const title = PLAN_ACTIVE[0];
      const since = await dbNow();
      const p = await newPage('owner');
      await openBoard(p, 'pipeline-board', PLANS[0]);
      const sc = scroller(p, 'pipeline-board');
      const dims = await sc.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
      soft(dims.sw > dims.cw + 100, 'Sales deals (9 stages) is wider than the screen and scrolls sideways', `${dims.sw} vs ${dims.cw}`);
      await sc.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      await p.waitForTimeout(600);
      const left = await sc.evaluate((el) => Math.round(el.scrollLeft));
      await snap(p, 'owner', 'sales-scrolled', `Sales deals scrolled to the far right (scrollLeft ${left}): Active has "${title}", Closed is empty`);
      await mouseDrag(p, card(p, 'pipeline-board', title), async () => {
        const b = (await stageList(p, s.Closed).boundingBox())!;
        return { x: b.x + b.width / 2, y: Math.max(b.y, 0) + 60 };
      }, async () => {
        soft((await placeholderIn(p, s.Closed)) === 1, 'Sales deals, scrolled: while held over the empty Closed, the placeholder is there');
        await snap(p, 'owner', 'sales-scrolled-held', `Sales deals, scrolled: "${title}" held over the empty last stage Closed`, { settle: false });
      });
      const d = await until(() => deal(title), (v) => v.stage_id === s.Closed, 12_000);
      soft(d.stage_id === s.Closed, 'Sales deals, scrolled sideways: Active → empty Closed is saved', d.stage_id === s.Active ? 'snapped back to Active' : '');
      soft(same(await stageMoves(d.id, since), [[s.Active, s.Closed]]), 'Sales deals, scrolled: audit log has Active → Closed');
      await p.reload();
      await p.getByTestId('pipeline-board').getByText(title).first().waitFor({ timeout: 20_000 });
      await settle(p);
      soft(same(await shownIn(p, s.Closed), [title]), 'Sales deals, scrolled: after a reload Closed shows the card');
      await snap(p, 'owner', 'sales-scrolled-saved', `Sales deals: after a reload "${title}" is in Closed`);
      await p.context().close();
    });
  }, 120_000);

  it('Sales deals: a Lead card held at the right edge scrolls the board, then is dropped in the empty last stage', async () => {
    await scenario('Sales deals, edge auto-scroll to the last stage', async () => {
      await resetSales();
      const title = PLANS[3];
      const since = await dbNow();
      const p = await newPage('owner');
      await openBoard(p, 'pipeline-board', title);
      const sc = scroller(p, 'pipeline-board');
      await sc.evaluate((el) => el.scrollTo({ left: 0 }));
      await p.waitForTimeout(300);
      const box = (await sc.boundingBox())!;
      const from = card(p, 'pipeline-board', title);
      await from.scrollIntoViewIfNeeded();
      const a = (await from.boundingBox())!;
      const y = a.y + a.height * 0.7;
      await p.mouse.move(a.x + a.width / 2, y);
      await p.mouse.down();
      await p.mouse.move(a.x + a.width / 2 + 10, y, { steps: 3 });
      await p.mouse.move(box.x + box.width - 15, y, { steps: 24 });
      const max = await sc.evaluate((el) => el.scrollWidth - el.clientWidth);
      const reached = await until(() => sc.evaluate((el) => Math.round(el.scrollLeft)), (v) => v >= max - 4, 8_000);
      soft(reached >= max - 4, 'Sales deals: a card held near the right edge scrolls the board sideways to the end', `scrollLeft ${reached} of ${max}`);
      const b = (await stageList(p, s.Closed).boundingBox())!;
      await p.mouse.move(b.x + b.width / 2, y, { steps: 10 });
      await p.waitForTimeout(500);
      soft((await placeholderIn(p, s.Closed)) === 1, 'Sales deals, after the edge scroll: placeholder in the empty Closed');
      await snap(p, 'owner', 'sales-edge-held', `Sales deals: "${title}" carried to the right edge (board scrolled to ${reached}), now over the empty Closed`, { settle: false });
      await p.mouse.up();
      const d = await until(() => deal(title), (v) => v.stage_id === s.Closed, 12_000);
      soft(d.stage_id === s.Closed, 'Sales deals: Lead → Closed after the edge scroll is saved', d.stage_id === s.Lead ? 'snapped back to Lead' : '');
      soft(same(await stageMoves(d.id, since), [[s.Lead, s.Closed]]), 'Sales deals, edge scroll: audit log has Lead → Closed');
      await snap(p, 'owner', 'sales-edge-saved', `Sales deals: "${title}" in Closed`);
      await p.context().close();
    });
  }, 120_000);
});

// ---------------------------------------------------------------- phone
describe('phone 390x844, press and hold', () => {
  /** Press and hold `title`, then (finger still down) bring the empty column on screen, `bring` decides how; drop on its middle. */
  async function phoneCase(c: Case, title: string, key: string, how: string, bring: (p: Page, touch: Awaited<ReturnType<typeof touchScreen>>, y: number) => Promise<string>) {
    await scenario(`${c.label}, phone, ${how}`, async () => {
      await c.reset();
      const since = await dbNow();
      const p = await newPage('owner', { phone: true });
      await openBoard(p, c.b, title);
      const touch = await touchScreen(p);
      const from = card(p, c.b, title);
      await from.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await p.waitForTimeout(400);
      const a = (await from.boundingBox())!;
      const start = { x: a.x + a.width * 0.45, y: a.y + a.height * 0.8 };
      await touch.start(start.x, start.y);
      await p.waitForTimeout(450);
      await touch.move(start.x, start.y - 2);
      await p.waitForTimeout(100);
      for (let i = 1; i <= 4; i++) await touch.move(start.x + (40 * i) / 4, start.y);
      await p.waitForTimeout(200);
      const lifted = await p.locator('[data-card-overlay]').count();
      soft(lifted > 0, `Phone, ${c.label}, ${how}: a quarter-second hold lifts "${title}"`);
      const detail = await bring(p, touch, start.y);
      const col = (await column(p, c.b, c.empty()).boundingBox())!;
      const mid = Math.max(90, Math.min(PHONE.width - 90, col.x + col.width / 2));
      for (let i = 1; i <= 6; i++) await touch.move(start.x + 40 + ((mid - start.x - 40) * i) / 6, start.y);
      await p.waitForTimeout(600);
      const ph = await placeholderIn(p, c.empty());
      const behind = await placeholderIn(p, c.long());
      await snap(p, 'owner', `phone-${c.b}-${key}-held`, `Phone, ${c.label}: "${title}" held, ${how} (${detail}); finger at x=${Math.round(mid)} over ${c.emptyName}`, { settle: false });
      soft(ph === 1 && behind === 0, `Phone, ${c.label}, ${how}: while held over the empty ${c.emptyName}, the placeholder is there and not in ${c.longName}`, `in ${c.emptyName}: ${ph}, in ${c.longName}: ${behind}; ${detail}`);
      await touch.end();
      await p.waitForTimeout(600);
      const d = await until(() => deal(title), (v) => v.stage_id === c.empty(), 12_000);
      const where = d.stage_id === c.long() ? c.longName : d.stage_id === c.empty() ? c.emptyName : d.stage_id;
      soft(d.stage_id === c.empty(), `Phone, ${c.label}, ${how}: the drop into empty ${c.emptyName} is saved`, `in ${where}`);
      soft(same(await stageMoves(d.id, since), d.stage_id === c.empty() ? [[c.long(), c.empty()]] : []), `Phone, ${c.label}, ${how}: card history matches the save`);
      soft((await p.getByRole('dialog').count()) === 0, `Phone, ${c.label}, ${how}: the drop opened nothing`);
      await snap(p, 'owner', `phone-${c.b}-${key}-dropped`, `Phone, ${c.label}: dropped; "${title}" is in ${where}`);
      await p.reload();
      await p.getByTestId(c.b).getByText(title).first().waitFor({ timeout: 20_000 });
      await settle(p);
      soft(same(await shownIn(p, c.empty()), d.stage_id === c.empty() ? [title] : []), `Phone, ${c.label}, ${how}: after a reload the screen matches the save`);
      const small = await smallTargets(p);
      note(`Phone, ${c.label}, ${how}, under 44x44 after the drag: ${small.join('; ') || 'nothing'}`);
      soft(small.length === 0, `Phone, ${c.label}: nothing to tap under 44x44 on the board`, small.slice(0, 5).join('; '));
      await snap(p, 'owner', `phone-${c.b}-${key}-reloaded`, `Phone, ${c.label}: after a reload`);
      await p.context().close();
    });
  }

  for (const c of CASES) {
    it(`${c.label}: hold a ${c.longName} card, the board scrolls sideways under it to ${c.emptyName}, drop`, async () => {
      // The board's own scroll moved while the card is held (what the edge
      // auto-scroll or a second finger does), then the finger onto the column.
      await phoneCase(c, c.titles[1], 'scrolled', 'board scrolled sideways under the held card', async (p) => {
        const left = await scroller(p, c.b).evaluate((el, id) => {
          const col = el.querySelector(`[data-column-id="${id}"]`)!.getBoundingClientRect();
          el.scrollLeft += col.left + col.width / 2 - window.innerWidth / 2;
          return Math.round(el.scrollLeft);
        }, c.empty());
        await p.waitForTimeout(500);
        return `board scrollLeft ${left}`;
      });
    }, 150_000);
  }

  it('Opportunity: hold a New card at the right edge until the board auto-scrolls to Replied, then drop on it', async () => {
    const c = CASES[0];
    await phoneCase(c, c.titles[2], 'edge', 'carried to the right edge (auto-scroll)', async (p, touch, y) => {
      const sc = scroller(p, c.b);
      const before = await sc.evaluate((el) => Math.round(el.scrollLeft));
      await touch.move(PHONE.width - 6, y);
      // Leave the edge as soon as Replied's left edge is past the screen's middle.
      const end = Date.now() + 6_000;
      let colLeft = 9999;
      while (Date.now() < end) {
        colLeft = await column(p, c.b, c.empty()).evaluate((el) => el.getBoundingClientRect().left);
        if (colLeft < PHONE.width * 0.5) break;
        await sleep(40);
      }
      await touch.move(PHONE.width / 2, y);
      await p.waitForTimeout(300);
      const after = await sc.evaluate((el) => Math.round(el.scrollLeft));
      const nowLeft = await column(p, c.b, c.empty()).evaluate((el) => Math.round(el.getBoundingClientRect().left));
      note(`Phone, Opportunity edge auto-scroll: scrollLeft ${before} → ${after}; Replied's left edge ${Math.round(colLeft)} when the finger left the edge, ${nowLeft} after`);
      soft(after > before + 100, 'Phone, Opportunity: a card held at the right edge scrolls the board sideways', `scrollLeft ${before} → ${after}`);
      return `scrollLeft ${before} → ${after}`;
    });
  }, 150_000);
});

// ---------------------------------------------------------------- columns and roles
describe('stage columns and roles', () => {
  it('owner: drags the empty Replied column after Call booked (toast, saved, Undo), then a card still drops into it', async () => {
    await scenario('owner column drag', async () => {
      await resetColumns();
      await resetOpp();
      const p = await newPage('owner');
      await openBoard(p, 'opportunity-board', ENQ[0]);
      const b = 'opportunity-board';
      soft((await cursorOf(column(p, b, o.replied))) === 'grab', 'Owner: columns show the grab hand');
      const fromPt = await midSpot(p, o.replied);
      soft(!!fromPt, 'Owner: an empty spot mid-screen on the Replied column to grab');
      if (!fromPt) return;
      const cb = (await column(p, b, o.call_booked).boundingBox())!;
      const toPt = { x: cb.x + cb.width * 0.75, y: fromPt.y };
      await columnDrag(p, fromPt, toPt, async () => {
        const side = await column(p, b, o.call_booked).locator('[data-testid="column-drop-indicator"]').getAttribute('data-side').catch(() => null);
        const g = await p.getByTestId('column-ghost').boundingBox().catch(() => null);
        note(`Owner column drag: grabbed ${fromPt.x},${fromPt.y}, held at ${Math.round(toPt.x)},${toPt.y}; drop line on Call booked: ${side}; lifted copy ${g ? `${Math.round(g.x)},${Math.round(g.y)} ${Math.round(g.width)}x${Math.round(g.height)}` : 'none'}`);
        soft(side === 'after', 'Owner: while held over the right half of Call booked, the drop line is on its right', String(side));
        soft(!!g && toPt.y >= g.y && toPt.y <= g.y + g.height, 'Owner: the lifted column copy is under the pointer');
        await snap(p, 'owner', 'column-drag-held', 'Owner: the empty Replied column lifted mid-screen and held over the right half of Call booked', { settle: false });
      });
      const order = await until(() => savedOrder(oppId), (v) => v[2] === 'replied', 12_000);
      soft(same(order, ['new', 'call_booked', 'replied', 'payment_pending', 'won', 'lost']), 'Owner: Replied now after Call booked, saved', order.join(', '));
      const toast = await p.getByText('Replied now sits after Call booked. Saved for everyone.').first().waitFor({ timeout: 8_000 }).then(() => true, () => false);
      soft(toast, 'Owner: toast "Replied now sits after Call booked. Saved for everyone."');
      await snap(p, 'owner', 'column-drag-saved', 'Owner: columns New, Call booked, Replied, ...');
      // A card into the moved (still empty) column.
      const title = ENQ[2];
      await mouseDrag(p, card(p, b, title), async () => {
        const l = (await stageList(p, o.replied).boundingBox())!;
        return { x: l.x + l.width / 2, y: Math.max(l.y, 0) + 40 };
      });
      const d = await until(() => deal(title), (v) => v.stage_id === o.replied, 12_000);
      soft(d.stage_id === o.replied, 'Owner: after the column move, a New card dropped into the empty Replied (now 3rd) is saved there');
      soft(same(await savedOrder(oppId), ['new', 'call_booked', 'replied', 'payment_pending', 'won', 'lost']), 'Owner: the card drop moved no column');
      await snap(p, 'owner', 'column-drag-card-after', `Owner: "${title}" dropped into Replied after the column move`);
      const undo = p.getByRole('button', { name: 'Undo', exact: true }).first();
      if (await undo.isVisible().catch(() => false)) note('Owner: the column-move toast was still up after the card drop (Undo not pressed, order reset by the test).');
      await p.context().close();
      await resetColumns();
    });
  }, 150_000);

  it('admin: drags a column on Sales deals and drops a Lead card into an empty stage', async () => {
    await scenario('admin', async () => {
      await resetColumns();
      await resetSales();
      const p = await newPage('admin');
      const b = 'pipeline-board';
      await openBoard(p, b, PLANS[0]);
      const draggable = await p.locator('[data-column-draggable]').count();
      soft(draggable === SALES.length, 'Admin: every column is draggable', `${draggable} of ${SALES.length}`);
      const fromPt = await midSpot(p, s.Qualified);
      if (fromPt) {
        const pb = (await column(p, b, s.Proposal).boundingBox())!;
        await columnDrag(p, fromPt, { x: pb.x + pb.width * 0.75, y: fromPt.y }, async () => {
          await snap(p, 'admin', 'column-drag-held', 'Admin, Sales deals: the empty Qualified column held over the right half of Proposal', { settle: false });
        });
        const order = await until(() => savedOrder(salesId), (v) => v[2] === 'Qualified', 12_000);
        soft(order[1] === 'Proposal' && order[2] === 'Qualified', 'Admin: Qualified dragged after Proposal, saved', order.slice(0, 4).join(', '));
        await snap(p, 'admin', 'column-drag-saved', 'Admin, Sales deals: Lead, Proposal, Qualified, ...');
      } else soft(false, 'Admin: an empty spot mid-screen on the Qualified column to grab');
      const title = PLANS[5];
      const since = await dbNow();
      await mouseDrag(p, card(p, b, title), async () => {
        const l = (await stageList(p, s.Negotiation).boundingBox())!;
        return { x: l.x + l.width / 2, y: Math.max(l.y, 0) + 40 };
      });
      const d = await until(() => deal(title), (v) => v.stage_id === s.Negotiation, 12_000);
      soft(d.stage_id === s.Negotiation, 'Admin: a Lead card dropped into the empty Negotiation is saved');
      soft(same(await stageMoves(d.id, since), [[s.Lead, s.Negotiation]]), 'Admin: audit log has Lead → Negotiation');
      await snap(p, 'admin', 'card-into-empty', `Admin, Sales deals: "${title}" in Negotiation`);
      await p.context().close();
      await resetColumns();
    });
  }, 150_000);

  it('agent: sees only their cards, no column dragging, and drops their card into an empty stage (both boards)', async () => {
    await scenario('agent', async () => {
      await resetColumns();
      await resetOpp();
      await resetSales();
      const p = await newPage('agent');
      // Opportunity
      await openBoard(p, 'opportunity-board', ENQ[0]);
      const seen = await shownIn(p, o.new);
      soft(same(seen, ENQ.slice(0, 15)), 'Agent, Opportunity: New shows only their 15 chats', `${seen.length} shown`);
      soft((await p.locator('[data-column-draggable]').count()) === 0, 'Agent: no draggable columns');
      const cur = await cursorOf(card(p, 'opportunity-board', ENQ[0]));
      soft(['grab', 'pointer'].includes(cur), 'Agent: their cards show a hand cursor', cur);
      const t1 = ENQ[9];
      const since = await dbNow();
      await card(p, 'opportunity-board', t1).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(300);
      await mouseDrag(p, card(p, 'opportunity-board', t1), async () => {
        const l = (await stageList(p, o.payment_pending).boundingBox())!;
        const f = (await card(p, 'opportunity-board', t1).boundingBox())!;
        return { x: l.x + l.width / 2, y: f.y + f.height / 2 };
      }, async () => {
        await snap(p, 'agent', 'opp-held', `Agent, Opportunity: "${t1}" held over the empty Payment pending`, { settle: false });
      }, { scroll: false });
      const d1 = await until(() => deal(t1), (v) => v.stage_id === o.payment_pending, 12_000);
      soft(d1.stage_id === o.payment_pending, 'Agent, Opportunity: their card dropped into the empty Payment pending is saved');
      soft(same(await stageMoves(d1.id, since), [[o.new, o.payment_pending]]), 'Agent, Opportunity: audit log has New → Payment pending');
      await snap(p, 'agent', 'opp-saved', `Agent, Opportunity: "${t1}" in Payment pending`);
      // Sales deals, keyboard
      await openBoard(p, 'pipeline-board', PLANS[0]);
      const seenS = await shownIn(p, s.Lead);
      soft(same(seenS, PLANS.slice(0, 15)), 'Agent, Sales deals: Lead shows only their 15 assigned deals', `${seenS.length} shown`);
      const t2 = PLANS[4];
      const since2 = await dbNow();
      await mainButton(p, 'pipeline-board', t2).scrollIntoViewIfNeeded();
      await mainButton(p, 'pipeline-board', t2).focus();
      await p.keyboard.press('Space');
      await p.waitForTimeout(300);
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(500);
      await snap(p, 'agent', 'sales-keyboard-held', `Agent, Sales deals, keyboard: "${t2}" moved right into Qualified`, { settle: false });
      await p.keyboard.press('Space');
      const d2 = await until(() => deal(t2), (v) => v.stage_id === s.Qualified, 12_000);
      soft(d2.stage_id === s.Qualified, 'Agent, Sales deals, keyboard: their deal moved into the empty Qualified is saved');
      soft(same(await stageMoves(d2.id, since2), [[s.Lead, s.Qualified]]), 'Agent, Sales deals: audit log has Lead → Qualified');
      await snap(p, 'agent', 'sales-keyboard-saved', `Agent, Sales deals: "${t2}" in Qualified`);
      await p.context().close();
    });
  }, 150_000);

  it('viewer: no draggable cards or columns, plain cursor, and a drag into an empty stage changes nothing (both boards)', async () => {
    await scenario('viewer', async () => {
      await resetColumns();
      await resetOpp();
      await resetSales();
      const p = await newPage('viewer');
      for (const b of ['opportunity-board', 'pipeline-board'] as const) {
        const titles = b === 'opportunity-board' ? ENQ : PLANS;
        const long = b === 'opportunity-board' ? o.new : s.Lead;
        const empty = b === 'opportunity-board' ? o.replied : s.Qualified;
        const label = b === 'opportunity-board' ? 'Opportunity' : 'Sales deals';
        await openBoard(p, b, titles[0]);
        soft((await p.locator('[data-card-draggable], [aria-roledescription="draggable"]').count()) === 0, `Viewer, ${label}: no draggable cards`);
        soft((await p.locator('[data-column-draggable]').count()) === 0, `Viewer, ${label}: no draggable columns`);
        const btn = b === 'opportunity-board' ? p.getByRole('button', { name: `Open ${titles[2]}`, exact: true }) : p.getByTestId(b).locator('button', { hasText: titles[2] }).first();
        const cur = await cursorOf(btn);
        note(`Viewer, ${label}: card cursor "${cur}"`);
        soft(!['grab', 'grabbing'].includes(cur), `Viewer, ${label}: cards don't show the grab hand`, cur);
        await mouseDrag(p, btn, async () => {
          const l = (await stageList(p, empty).boundingBox())!;
          return { x: l.x + l.width / 2, y: Math.max(l.y, 0) + 40 };
        });
        await p.waitForTimeout(800);
        if ((await p.getByRole('dialog').count()) > 0) {
          note(`Viewer, ${label}: the press-and-release opened the card (read-only view); closed with Escape`);
          await p.keyboard.press('Escape');
        }
        soft(same(await savedIn(long), titles) && same(await savedIn(empty), []), `Viewer, ${label}: a drag into the empty stage changes nothing in the database`);
        soft(same(await shownIn(p, empty), []), `Viewer, ${label}: nothing moved on screen`);
        await snap(p, 'viewer', `${b}-drag-nothing`, `Viewer, ${label}: after trying to drag "${titles[2]}" into the empty stage, nothing moved`);
      }
      await p.context().close();
    });
  }, 150_000);
});

describe('the whole run', () => {
  it('no uncaught page errors (soft)', () => {
    soft(pageErrors.length === 0, 'No uncaught page errors in any page', pageErrors.slice(0, 3).join(' | '));
  });
  it('setup worked (the only hard check)', () => {
    expect(oppId && salesId).toBeTruthy();
  });
});
