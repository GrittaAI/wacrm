// Boards (part 1: one screen for every board, Opportunity first), end to
// end in a real Chromium on the production build (fresh Postgres, local
// AWS fakes).
//
// One account (money in rupees) with an owner, an admin, an agent and a
// viewer; enquiries on the Opportunity board and a second board, "Coaching
// renewals", with a few deals. Two more accounts stand in for coaches from
// before the rename: one whose board was still called "Enquiries" and one
// who had renamed it "Leads"; migration 073's rename runs on them.
//
// Checks the menu, the tabs and their counts, the URL (?board=<id>, a
// reload, a bogus id, the old /enquiries and /pipelines links), Add board
// (templates, rename / add / remove / reorder stages by keyboard and by
// mouse, what is saved), the Opportunity board's own sheets, deleting a
// board, what each role sees, light mode, a phone (tabs swipe with no
// scroll bar, nothing to tap under 44x44), the hand cursor, the loading
// shimmer and uncaught page errors. Moving stages by dragging their
// columns: mouse (from an empty part of the column) on Opportunity and on
// another board, Undo, a reload, a card drag after it, the keyboard, what
// agents and viewers can't do, and a phone (press and hold, quick swipe,
// no arrow buttons, 44px taps). Currency (part 2): the money icon and
// amounts follow the account's currency (INR with Indian grouping, EUR,
// and AED shown as a text symbol); a card added in dollars follows the
// owner's switch to rupees, screenshots from 70. Card drag (part 3): cards
// keep the order they are dragged into (mouse, across stages at the drop
// spot, keyboard, press and hold on a phone on both boards with sideways
// scrolling near the edge, a short tap still opens, viewers can't, light
// mode), screenshots from 90. Every step saves a screenshot to
// e2e-screenshots/boards/ with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/boards.browser.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { screenshotWholePage, sidewaysOverflow } from './app-frame';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/boards');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'admin' | 'agent' | 'viewer' | 'old' | 'renamed';
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  admin: 'Priya Admin',
  agent: 'Ravi Agent',
  viewer: 'Vik Viewer',
  old: 'Omar Oldboard',
  renamed: 'Lata Leads',
};

const SALES = ['New', 'Contacted', 'Call booked', 'Proposal sent', 'Won', 'Lost'];
const RENEWALS = ['Due soon', 'Reminded', 'Renewed', 'Not renewing'];
// What the owner ends up with in Add board (see the test for the steps).
const AFTER_KEYBOARD = ['New', 'Discovery call', 'Call booked', 'Onboarding', 'Won', 'Lost'];
const FINAL = ['New', 'Call booked', 'Discovery call', 'Onboarding', 'Won', 'Lost'];

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let renewalsId = '';
let opportunityId = '';
let corporateId = '';
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
const tapNotes: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Boards (part 1): browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Phone tap targets and cursors',
      ...tapNotes.map((c) => `- ${c}`),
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

/** Waits until nothing in `el` (itself included) is animating: a sheet sliding in, a fade. */
async function settleAnimations(el: Locator) {
  await el.evaluate(async (node) => {
    // A transition can start a frame or two after the element shows.
    for (let quiet = 0; quiet < 3; ) {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const running = node.getAnimations({ subtree: true }).filter((a) => a.playState === 'running');
      if (!running.length) {
        quiet += 1;
        continue;
      }
      quiet = 0;
      await Promise.all(running.map((a) => a.finished.catch(() => null)));
    }
  });
}

/**
 * A screenshot, numbered in order. `number` gives a shot its own fixed
 * number (and leaves the count alone), for a shot added to a test after
 * the ones that follow it were numbered, so their names stay the same.
 */
async function snap(p: Page, who: Role, name: string, note: string, opts: { fullPage?: boolean; settle?: boolean; number?: number } = {}) {
  const n = opts.number ?? (shot += 1);
  const file = `${String(n).padStart(2, '0')}-${who}-${name}.png`;
  if (opts.settle !== false) await settle(p);
  if (opts.fullPage) await screenshotWholePage(p, { path: path.join(OUT, file) });
  else await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${n} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${note} |`);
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
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  const p = await ctx.newPage();
  // The app's own light / dark switch follows the system until the user picks.
  if (opts.scheme === 'light') await p.addInitScript(() => localStorage.setItem('wacrm.mode', 'light'));
  return p;
}

const sidebar = (p: Page) => p.locator('aside[aria-label="Primary"]');
const tabs = (p: Page) => p.getByTestId('board-tabs');
const oppTab = (p: Page) => p.getByTestId('board-tab-opportunity');
const renewalsTab = (p: Page) => p.getByTestId(`board-tab-${renewalsId}`);
const dialog = (p: Page) => p.getByTestId('add-board-dialog');
const count = (tab: Locator) => tab.locator('[data-testid$="-count"]');

/** Tab labels in order, without their counts. */
async function tabNames(p: Page): Promise<string[]> {
  return tabs(p)
    .getByRole('tab')
    .evaluateAll((els) =>
      els.map((el) => {
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('[data-testid$="-count"]').forEach((c) => c.remove());
        return (clone.textContent ?? '').trim();
      }),
    );
}

/** Stage names typed in the Add board dialog, top to bottom. */
async function draftStages(p: Page): Promise<string[]> {
  return dialog(p)
    .locator('input[data-testid^="add-board-stage-name-"]')
    .evaluateAll((els) => (els as HTMLInputElement[]).map((el) => el.value));
}

/** Stage headings on an ordinary (non-Opportunity) board, left to right. */
async function boardStages(p: Page): Promise<string[]> {
  return p.getByTestId('pipeline-board').locator('h3').allInnerTexts();
}

/** Every column header on the screen lies inside the 1440px window (none cut off, none past the right edge). */
async function headersInView(p: Page, sel: string): Promise<{ inside: boolean; boxes: string[] }> {
  return p.locator(sel).evaluateAll((els) => {
    const w = window.innerWidth;
    let inside = els.length > 0;
    const boxes = els.map((e) => {
      const r = (e.closest('header') ?? e).getBoundingClientRect();
      if (r.left < 0 || r.right > w) inside = false;
      return `${(e.textContent ?? '').trim()} ${Math.round(r.left)}-${Math.round(r.right)}`;
    });
    return { inside, boxes };
  });
}

/**
 * Open cards someone sees on a board: the card titles on screen, looked up
 * in the database, keeping those whose deal is open. A tab's count should
 * equal this.
 */
async function openCardsSeen(p: Page, pipelineId: string, opportunity: boolean): Promise<{ seen: string[]; open: number }> {
  const seen = opportunity
    ? (await p.getByTestId('opportunity-board').locator('button[aria-label^="Open "]').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/^Open /, ''))))
    : await p.getByTestId('pipeline-board').locator('h4').allInnerTexts();
  const unique = [...new Set(seen)];
  const r = await sql.query(`SELECT count(*) FROM deals WHERE pipeline_id = $1 AND status = 'open' AND title = ANY($2)`, [pipelineId, unique]);
  return { seen: unique, open: Number(r.rows[0].count) };
}

async function cursorOf(l: Locator): Promise<string> {
  return l.evaluate((el) => getComputedStyle(el).cursor);
}

/** Every visible clickable thing under `root` that doesn't show the hand cursor (drag handles listed apart). */
async function notPointer(p: Page, root: string): Promise<{ bad: string[]; handles: string[] }> {
  return p.evaluate((rootSel) => {
    const sel = 'button, a[href], select, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"]:not(input)';
    const bad: string[] = [];
    const handles: string[] = [];
    for (const scope of Array.from(document.querySelectorAll(rootSel))) {
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
        const cursor = getComputedStyle(el).cursor;
        const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        if (el.dataset.testid?.startsWith('add-board-stage-handle-')) handles.push(`${label}: ${cursor}`);
        // A card that can be dragged shows the grab hand (part 3) on its
        // own main button (its keyboard handle, data-card-main) only;
        // any other control inside a card must keep the hand.
        else if (cursor === 'grab' && el.matches('[data-card-draggable] [data-card-main]')) continue;
        else if (cursor !== 'pointer') bad.push(`${el.tagName.toLowerCase()} "${label}": ${cursor}`);
      }
    }
    return { bad, handles };
  }, root);
}

/** Every visible control smaller than a fingertip (same rules as click-through's phone audit). */
async function smallTargets(p: Page, root = 'body'): Promise<string[]> {
  return p.evaluate(
    ([min, rootSel]) => {
      const sel =
        'button, a[href], select, summary, textarea, input:not([type="hidden"]), [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"]';
      const out: string[] = [];
      const seen = new Set<Element>();
      for (const scope of Array.from(document.querySelectorAll(rootSel as string))) {
        for (const el of Array.from(scope.querySelectorAll<HTMLElement>(sel))) {
          if (seen.has(el)) continue;
          seen.add(el);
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
          if (r.bottom < 0 || r.right < 0) continue;
          if (Math.round(r.height) < (min as number) || Math.round(r.width) < (min as number)) {
            const name = (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute('role') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
            out.push(`${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
      }
      return out;
    },
    [TAP_MIN, root] as const,
  );
}

/** Drag `handle` with the mouse onto the middle (a little above) of `target`. */
async function mouseDrag(p: Page, handle: Locator, target: Locator) {
  await handle.scrollIntoViewIfNeeded();
  const a = (await handle.boundingBox())!;
  const b = (await target.boundingBox())!;
  const x = a.x + a.width / 2;
  const up = b.y < a.y;
  await p.mouse.move(x, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(x, a.y + a.height / 2 + (up ? -8 : 8), { steps: 4 });
  await p.mouse.move(x, b.y + b.height / 2 + (up ? -4 : 4), { steps: 12 });
  await p.waitForTimeout(250);
  await p.mouse.up();
}

/** Left edge and width of each element matching `sel`, rounded to whole px. */
async function columnBoxes(p: Page, sel: string): Promise<{ x: number; w: number }[]> {
  return p.locator(sel).evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left), w: Math.round(r.width) };
    }),
  );
}

/** Whether two lists of column boxes line up (same count, each edge and width within 2px). */
function sameColumns(a: { x: number; w: number }[], b: { x: number; w: number }[]): boolean {
  return a.length === b.length && a.every((c, i) => Math.abs(c.x - b[i].x) <= 2 && Math.abs(c.w - b[i].w) <= 2);
}
const fmtBoxes = (b: { x: number; w: number }[]) => b.map((c) => `${c.x}+${c.w}`).join(', ');

/**
 * Words that shouldn't be on /boards any more: "pipeline" (bar the metric
 * labels "Pipeline value") and, for the owner, "enquir...". Returns what was found.
 */
async function oldWords(p: Page, root = 'body', allow?: RegExp): Promise<{ pipeline: string[]; enquir: string[] }> {
  let text = (await p.locator(root).first().innerText()).replace(/Pipeline value/gi, '');
  if (allow) text = text.replace(allow, '');
  const around = (re: RegExp) => [...text.matchAll(re)].map((m) => text.slice(Math.max(0, m.index! - 25), m.index! + 35).replace(/\s+/g, ' ').trim());
  return { pipeline: around(/pipeline/gi), enquir: around(/enquir/gi) };
}

/** Hold /api/data calls whose body mentions `marker` until `release()` (to catch the loading state). */
async function holdData(p: Page, marker: string) {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await p.route('**/api/data**', async (route) => {
    if ((route.request().postData() ?? '').includes(marker)) await held;
    await route.continue().catch(() => {});
  });
  return release;
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    // What redeeming an invite does: join the owner's account with this role.
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [people.owner.accountId, r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);

  const contact = async (name: string, phone: string, assignee: string | null = null) => {
    const c = await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [owner, acct, phone, name]);
    const conv = await sql.query(
      `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
      [owner, acct, c.rows[0].id, assignee],
    );
    await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [conv.rows[0].id, `Hi, I am ${name}`]);
    return c.rows[0].id as string;
  };
  const riya = await contact('Riya Sharma', '+919811400001', people.agent.id);
  const karan = await contact('Karan Mehta', '+919811400002');
  const neha = await contact('Neha Rao', '+919811400003');
  const arjun = await contact('Arjun Nair', '+919811400004');
  const meera = await contact('Meera Iyer', '+919811400005');

  // A fresh account's enquiries board, made the way the app makes it.
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  const stage = async (pipeline: string, key: string) =>
    (await sql.query(`SELECT id FROM pipeline_stages WHERE pipeline_id=$1 AND stage_key=$2`, [pipeline, key])).rows[0].id as string;
  const deal = async (o: { contact: string; pipeline: string; stage: string; title: string; value?: number; status?: string; closedDaysAgo?: number }) =>
    sql.query(
      // In the account's currency, as the deal form saves it.
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, closed_at, currency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::int IS NULL THEN NULL ELSE now() - make_interval(days => $9::int) END, 'INR')`,
      [owner, acct, o.contact, o.pipeline, o.stage, o.title, o.value ?? 0, o.status ?? 'open', o.closedDaysAgo ?? null],
    );
  // Opportunity: three open enquiries (Riya's chat is the agent's) and one won two days ago.
  await deal({ contact: riya, pipeline: opportunityId, stage: await stage(opportunityId, 'new'), title: 'Riya Sharma' });
  await deal({ contact: karan, pipeline: opportunityId, stage: await stage(opportunityId, 'new'), title: 'Karan Mehta' });
  await deal({ contact: neha, pipeline: opportunityId, stage: await stage(opportunityId, 'call_booked'), title: 'Neha Rao' });
  await deal({ contact: meera, pipeline: opportunityId, stage: await stage(opportunityId, 'won'), title: 'Meera Iyer', status: 'won', closedDaysAgo: 2 });

  // A second board, made a moment later so it sorts after Opportunity.
  renewalsId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Coaching renewals', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  const rStage: Record<string, string> = {};
  for (const [i, name] of RENEWALS.entries()) {
    rStage[name] = (await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3) RETURNING id`, [renewalsId, name, i])).rows[0].id;
  }
  await deal({ contact: arjun, pipeline: renewalsId, stage: rStage['Due soon'], title: 'Arjun 12-week renewal', value: 11999 });
  await deal({ contact: karan, pipeline: renewalsId, stage: rStage['Due soon'], title: 'Karan monthly renewal', value: 4999 });
  await deal({ contact: meera, pipeline: renewalsId, stage: rStage['Reminded'], title: 'Meera 6-month renewal', value: 24999 });
  await deal({ contact: neha, pipeline: renewalsId, stage: rStage['Renewed'], title: 'Neha renewed', value: 11999, status: 'won', closedDaysAgo: 1 });

  // Two coaches from before the rename: one never touched the board's
  // name ("Enquiries"), one renamed it ("Leads"). Then migration 073's
  // rename runs, as it did on the live database.
  for (const [r, name] of [['old', 'Enquiries'], ['renamed', 'Leads']] as const) {
    people[r] = await createCoach(NAMES[r]);
    const id = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [people[r].accountId])).rows[0].id;
    await sql.query(`UPDATE pipelines SET name = $1 WHERE id = $2`, [name, id]);
  }
  const migration = readFileSync(path.resolve(__dirname, '../../supabase/migrations/073_boards_opportunity.sql'), 'utf8');
  const rename = migration.match(/UPDATE public\.pipelines[\s\S]*?;/)?.[0];
  if (!rename) throw new Error('073 has no rename statement');
  await sql.query(rename);

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('owner on a laptop (dark)', () => {
  it('shows a shimmer shaped like the board while it loads, never loading text', async () => {
    const p = await newPage(people.owner);
    // Hold the Opportunity board's own data call.
    let release = await holdData(p, 'ensure_enquiries_pipeline');
    await p.goto(`${app()}/boards`);
    await p.getByTestId('board-skeleton').waitFor({ timeout: 20_000 });
    expect(await p.locator('main').innerText()).not.toMatch(/loading|waking up|please wait/i);
    await snap(p, 'owner', 'loading-opportunity', 'Opportunity board loading: column-shaped shimmer, no text', { settle: false });
    const skelOpp = await columnBoxes(p, '[data-testid="board-skeleton"] > div');
    release();
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    expect(await p.getByTestId('board-skeleton').count()).toBe(0);
    // The shimmer's six columns sit exactly where the six real columns land.
    const realOpp = await columnBoxes(p, '[data-testid="opportunity-board"] section');
    tapNotes.push(`Loading shimmer vs Opportunity columns at 1440px (left+width px): shimmer ${fmtBoxes(skelOpp)}; real ${fmtBoxes(realOpp)}`);
    expect(skelOpp.length, 'shimmer columns').toBe(6);
    expect(sameColumns(skelOpp, realOpp), `shimmer columns ${fmtBoxes(skelOpp)} vs real ${fmtBoxes(realOpp)}`).toBe(true);
    await p.unrouteAll({ behavior: 'ignoreErrors' });

    // Another board: hold its stages.
    release = await holdData(p, '"pipeline_stages"');
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await p.getByTestId('board-skeleton').waitFor({ timeout: 20_000 });
    expect(await p.locator('main').innerText()).not.toMatch(/loading|waking up|please wait/i);
    await snap(p, 'owner', 'loading-board', 'Coaching renewals loading: column-shaped shimmer, no text', { settle: false });
    const skelRen = await columnBoxes(p, '[data-testid="board-skeleton"] > div');
    release();
    await p.getByTestId('pipeline-board').getByText('Arjun 12-week renewal').waitFor({ timeout: 20_000 });
    const realRen = await columnBoxes(p, '[data-testid="pipeline-board"] .pipeline-scroll > div');
    // Six shimmer columns, each as wide as a column of a six-column board
    // (the Opportunity board's); this board has four stages, so its real
    // columns share the row four ways and are wider (noted, not failed).
    tapNotes.push(`Loading shimmer on Coaching renewals (4 stages) at 1440px: shimmer ${fmtBoxes(skelRen)}; real ${fmtBoxes(realRen)}`);
    expect(skelRen.length, 'shimmer columns on another board').toBe(6);
    expect(sameColumns(skelRen, realOpp), `renewals shimmer ${fmtBoxes(skelRen)} vs six-column board ${fmtBoxes(realOpp)}`).toBe(true);
    check(`While a board loads, a column-shaped shimmer (board-skeleton) shows and no loading text, on Opportunity and on another board; it has six columns at the same left edge and width as the six real Opportunity columns (within 2px: ${fmtBoxes(realOpp)})`);
    await p.context().close();
  });

  it('has Boards under Sales in the menu, with no Pipelines or Enquiries', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard`);
    await sidebar(p).locator('nav[aria-busy="false"]').waitFor({ timeout: 20_000 });
    const menu = await sidebar(p).innerText();
    expect(menu).toContain('Boards');
    expect(menu).not.toMatch(/Pipelines?\b/);
    expect(menu).not.toMatch(/Enquiries/);
    // Group labels are drawn in capitals (CSS), so compare without case.
    const at = (s: string) => menu.toLowerCase().indexOf(s.toLowerCase());
    expect(at('Sales')).toBeGreaterThanOrEqual(0);
    expect(at('Sales')).toBeLessThan(at('Boards'));
    expect(at('Boards')).toBeLessThan(at('Contacts'));
    expect(at('Contacts')).toBeLessThan(at('Coaching'));
    expect(await sidebar(p).locator('a[href="/boards"]').count()).toBeGreaterThan(0);
    expect(await sidebar(p).locator('a[href="/enquiries"], a[href="/pipelines"]').count()).toBe(0);
    await snap(p, 'owner', 'menu', 'Menu: Sales group is Boards, Contacts; no Pipelines or Enquiries');
    await sidebar(p).locator('a[href="/boards"]').first().click();
    await p.waitForURL((u) => u.pathname === '/boards');
    await expect(p.locator('header h1').first().innerText()).resolves.toBe('Boards');
    check('Menu: Sales group shows Boards then Contacts; no Pipelines or Enquiries entries; clicking Boards opens /boards titled Boards');
    await p.context().close();
  });

  it('opens on the Opportunity tab first, with open-card counts on each tab', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect.poll(() => tabNames(p), { timeout: 15_000 }).toEqual(['Opportunity', 'Coaching renewals']);
    expect(await tabs(p).getByRole('tab').first().getAttribute('data-testid')).toBe('board-tab-opportunity');
    await expect(oppTab(p).getAttribute('aria-selected')).resolves.toBe('true');
    await expect(renewalsTab(p).getAttribute('aria-selected')).resolves.toBe('false');
    await expect.poll(() => count(oppTab(p)).innerText(), { timeout: 15_000 }).toBe('3');
    await expect.poll(() => count(renewalsTab(p)).innerText(), { timeout: 15_000 }).toBe('3');
    for (const who of ['Riya Sharma', 'Karan Mehta', 'Neha Rao', 'Meera Iyer']) {
      await p.getByTestId('opportunity-board').getByText(who).first().waitFor();
    }
    expect(new URL(p.url()).search).toBe('');
    await expect(p.getByTestId('boards-add-board').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('opportunity-edit-stages').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('opportunity-add-enquiry').isVisible()).resolves.toBe(true);
    // The design's header: "Add card" on every board, one line under the title.
    await expect(p.getByTestId('opportunity-add-enquiry').innerText()).resolves.toBe('Add card');
    expect(await p.getByTestId('opportunity-board').getByText("People who messaged you and haven't signed up yet", { exact: false }).count()).toBe(0);
    // Six columns fit side by side at 1440px: nothing scrolls sideways.
    const oppScroll = await p.getByTestId('opportunity-board').locator('section').first().evaluate((el) => {
      const s = el.parentElement as HTMLElement;
      return { over: s.scrollWidth - s.clientWidth, columns: s.children.length };
    });
    expect(oppScroll.columns).toBe(6);
    expect(oppScroll.over, 'Opportunity columns scroll sideways at 1440px').toBeLessThanOrEqual(0);
    const headHeights = await p.getByTestId('opportunity-board').locator('section h2').evaluateAll((els) =>
      els.map((e) => `${e.textContent}: ${Math.round(e.getBoundingClientRect().height)}px`),
    );
    tapNotes.push(`Opportunity at 1440px, column title heights (one line is about 17px): ${headHeights.join(', ')}`);
    // Every column's header is fully inside the window (sidebar open).
    await expect(sidebar(p).isVisible()).resolves.toBe(true);
    const oppHeads = await headersInView(p, '[data-testid="opportunity-board"] section h2');
    tapNotes.push(`Opportunity at 1440px, column headers (left-right px): ${oppHeads.boxes.join('; ')}`);
    expect(oppHeads.inside, `Opportunity column headers outside the window: ${oppHeads.boxes.join('; ')}`).toBe(true);
    // "Payment pending" stays on one line: as tall as "New".
    const titleHeight = (name: string) =>
      p.getByTestId('opportunity-board').locator('section h2', { hasText: new RegExp(`^${name}$`) }).evaluate((e) => Math.round(e.getBoundingClientRect().height));
    const oneLine = await titleHeight('New');
    const paymentPending = await titleHeight('Payment pending');
    // Soft, so the rest of the screen is still checked and pictured.
    expect.soft(paymentPending, '"Payment pending" wraps onto two lines').toBe(oneLine);
    if (paymentPending !== oneLine) check(`FAILED: "Payment pending" column title wraps onto two lines at 1440px (${paymentPending}px tall; a one-line title such as New is ${oneLine}px)`);
    // The tab's count is the number of open cards the owner sees.
    const ownerOpp = await openCardsSeen(p, opportunityId, true);
    expect(Number(await count(oppTab(p)).innerText()), `Opportunity tab count vs open cards seen (${ownerOpp.seen.join(', ')})`).toBe(ownerOpp.open);
    // Hand cursor on the tabs and Add board.
    for (const l of [oppTab(p), renewalsTab(p), p.getByTestId('boards-add-board')]) {
      await expect(cursorOf(l)).resolves.toBe('pointer');
    }
    const { bad } = await notPointer(p, 'main');
    expect(bad, 'controls on /boards without the hand cursor').toEqual([]);
    // Old words: no "pipeline" (bar "Pipeline value") and no "enquir..." anywhere on the screen.
    const words = await oldWords(p);
    expect(words.pipeline, '"pipeline" on the Opportunity tab').toEqual([]);
    expect(words.enquir, '"enquir..." on the Opportunity tab').toEqual([]);
    await snap(p, 'owner', 'opportunity', 'Boards opens on Opportunity (3 open), then Coaching renewals (3 open), then + Add board');
    check('Wording on the Opportunity tab (whole page, menu included): no "pipeline" (other than "Pipeline value") and no "enquir..."');
    check('/boards opens on the Opportunity tab (first, selected, no ?board=), tabs show 3 and 3 open cards; Edit stages, Add card and Add board are shown to the owner; one subtitle; six columns fit at 1440px with the sidebar open (every column header inside the window, no sideways scroll), "Payment pending" on one line; the tab count (3) equals the open cards shown');
    check('Hand cursor on both tabs, Add board and every other control on /boards');
    await p.context().close();
  });

  it('shows the other board on its tab, in the URL, and keeps it after a reload', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await renewalsTab(p).click();
    await p.waitForURL((u) => u.searchParams.get('board') === renewalsId);
    const board = p.getByTestId('pipeline-board');
    await board.getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    await expect(board.getAttribute('data-board-id')).resolves.toBe(renewalsId);
    await expect(renewalsTab(p).getAttribute('aria-selected')).resolves.toBe('true');
    await expect(oppTab(p).getAttribute('aria-selected')).resolves.toBe('false');
    expect(await boardStages(p)).toEqual(RENEWALS);
    for (const d of ['Arjun 12-week renewal', 'Karan monthly renewal', 'Meera 6-month renewal']) await board.getByText(d).waitFor();
    expect(await p.getByTestId('opportunity-board').count()).toBe(0);
    await expect(p.getByTestId('pipeline-edit-board').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('pipeline-add-deal').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('pipeline-add-deal').innerText()).resolves.toBe('Add card');
    const ownerRen = await openCardsSeen(p, renewalsId, false);
    expect(Number(await count(renewalsTab(p)).innerText()), `renewals tab count vs open cards seen (${ownerRen.seen.join(', ')})`).toBe(ownerRen.open);
    expect(await p.getByTestId('pipeline-board').getByText("People who messaged you and haven't signed up yet", { exact: false }).count()).toBe(0);
    const renWords = await oldWords(p);
    expect(renWords.pipeline, '"pipeline" on Coaching renewals (other than Pipeline value)').toEqual([]);
    expect(renWords.enquir, '"enquir..." on Coaching renewals').toEqual([]);
    await snap(p, 'owner', 'renewals', 'Coaching renewals tab: its four stages and deals; URL ?board=<id>');
    // Add card on an ordinary board opens a sheet titled "Add card".
    await p.getByTestId('pipeline-add-deal').click();
    const addSheet = p.locator('[data-slot="sheet-content"]');
    await addSheet.waitFor({ timeout: 10_000 });
    await expect(addSheet.locator('[data-slot="sheet-title"]').innerText()).resolves.toBe('Add card');
    const sheetText = (await addSheet.innerText()).replace(/Pipeline value/gi, '');
    expect(sheetText, 'old words in the Add card sheet').not.toMatch(/pipeline|enquir|\bdeal\b/i);
    await snap(p, 'owner', 'renewals-add-card', 'Add card on Coaching renewals: the sheet is titled "Add card"');
    await p.keyboard.press('Escape');
    await addSheet.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
    check('Coaching renewals: no "pipeline" (other than "Pipeline value") or "enquir..." on the page; Add card opens a sheet titled "Add card" with no "pipeline", "enquir..." or "deal" in it');
    check('Clicking the second tab opens Coaching renewals (its stages Due soon, Reminded, Renewed, Not renewing and its deals), URL ?board=<its id>, tab selected, button "Add card", tab count equals the open cards shown');

    await p.reload();
    await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    expect(new URL(p.url()).searchParams.get('board')).toBe(renewalsId);
    await expect(renewalsTab(p).getAttribute('aria-selected')).resolves.toBe('true');
    await snap(p, 'owner', 'renewals-reloaded', 'After a reload the same tab is still open');
    check('A reload keeps the Coaching renewals tab open');

    await oppTab(p).click();
    await p.waitForURL((u) => u.pathname === '/boards' && !u.searchParams.has('board'));
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    check('Clicking Opportunity goes back to plain /boards');
    await p.context().close();
  });

  it('sends old links and bad board ids to the right place', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/enquiries`);
    await p.waitForURL((u) => u.pathname === '/boards');
    expect(new URL(p.url()).search).toBe('');
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await snap(p, 'owner', 'enquiries-redirect', '/enquiries lands on /boards, Opportunity tab');

    await p.goto(`${app()}/pipelines?x=1`);
    await p.waitForURL((u) => u.pathname === '/boards');
    expect(new URL(p.url()).searchParams.get('x')).toBe('1');
    await p.getByTestId('opportunity-board').waitFor({ timeout: 20_000 });

    await p.goto(`${app()}/pipelines?board=${renewalsId}`);
    await p.waitForURL((u) => u.pathname === '/boards' && u.searchParams.get('board') === renewalsId);
    await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    check('/enquiries redirects to /boards; /pipelines?x=1 to /boards?x=1; /pipelines?board=<id> opens that board on /boards');

    await p.goto(`${app()}/boards?board=00000000-0000-4000-8000-000000000000`);
    await p.waitForURL((u) => u.pathname === '/boards' && !u.searchParams.has('board'), { timeout: 20_000 });
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect(oppTab(p).getAttribute('aria-selected')).resolves.toBe('true');
    await snap(p, 'owner', 'bogus-board', 'A link to a board that does not exist goes back to /boards (Opportunity)');
    check('/boards?board=<unknown id> goes back to /boards on the Opportunity tab');

    // Another account's board id counts as unknown too.
    const other = (await sql.query(`SELECT id FROM pipelines WHERE account_id = $1`, [people.old.accountId])).rows[0].id;
    await p.goto(`${app()}/boards?board=${other}`);
    await p.waitForURL((u) => u.pathname === '/boards' && !u.searchParams.has('board'), { timeout: 20_000 });
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    check("/boards?board=<another account's board> goes back to /boards (Opportunity) and shows nothing of the other account");
    await p.context().close();
  });

  it('adds a board from a template, with stages renamed, added, removed and reordered', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await p.getByTestId('boards-add-board').click();
    const d = dialog(p);
    await d.waitFor();
    const nameFocused = await p.getByTestId('add-board-name').evaluate((el) => el === document.activeElement);
    tapNotes.push(`Add board: name box focused on open: ${nameFocused}`);
    await expect(p.getByTestId('add-board-template-sales').getAttribute('aria-checked')).resolves.toBe('true');
    expect(await draftStages(p)).toEqual(SALES);
    await expect(p.getByTestId('add-board-currency-note').innerText()).resolves.toContain('₹');
    await expect(p.getByTestId('add-board-create').isDisabled()).resolves.toBe(true);
    for (const id of ['add-board-template-sales', 'add-board-template-renewals', 'add-board-template-blank', 'add-board-cancel', 'add-board-add-stage', 'add-board-stage-remove-0']) {
      await expect(cursorOf(p.getByTestId(id)), `${id} cursor`).resolves.toBe('pointer');
    }
    await snap(p, 'owner', 'add-board-sales', 'Add board: Sales template picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost; ₹ note');
    check('Add board opens with Sales picked, stages New, Contacted, Call booked, Proposal sent, Won, Lost, a note naming ₹, and Create disabled until named');

    await p.getByTestId('add-board-template-renewals').click();
    await expect(p.getByTestId('add-board-template-renewals').getAttribute('aria-checked')).resolves.toBe('true');
    await expect(p.getByTestId('add-board-template-sales').getAttribute('aria-checked')).resolves.toBe('false');
    expect(await draftStages(p)).toEqual(RENEWALS);
    await snap(p, 'owner', 'add-board-renewals', 'Renewals template: Due soon, Reminded, Renewed, Not renewing');
    await p.getByTestId('add-board-template-blank').click();
    await expect(p.getByTestId('add-board-template-blank').innerText()).resolves.toContain('Start with two stages and add your own');
    expect(await draftStages(p)).toEqual(['To do', 'Done']);
    // The last stage can't be removed: remove one, and the other's button is disabled.
    await expect(p.getByTestId('add-board-stage-remove-0').isDisabled()).resolves.toBe(false);
    await p.getByTestId('add-board-stage-remove-1').click();
    expect(await draftStages(p)).toEqual(['To do']);
    await expect(p.getByTestId('add-board-stage-remove-0').isDisabled()).resolves.toBe(true);
    await p.getByTestId('add-board-template-blank').click();
    expect(await draftStages(p)).toEqual(['To do', 'Done']);
    await snap(p, 'owner', 'add-board-blank', 'Blank template: "Start with two stages and add your own", stages To do and Done');
    check('Renewals template gives Due soon, Reminded, Renewed, Not renewing; Blank ("Start with two stages and add your own") gives To do and Done, and the last stage left cannot be removed');

    await p.getByTestId('add-board-template-sales').click();
    expect(await draftStages(p)).toEqual(SALES);
    // Typed key by key (spaces and arrow keys must still work in the boxes
    // now that the drag listens to keys on the whole page).
    await p.getByTestId('add-board-name').click();
    await p.keyboard.type('Corporate welness');
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft');
    await p.keyboard.type('l');
    await expect(p.getByTestId('add-board-name').inputValue()).resolves.toBe('Corporate wellness');
    // Rename Contacted (typed, with a space), remove Proposal sent, add a stage.
    await p.getByTestId('add-board-stage-name-1').fill('');
    await p.getByTestId('add-board-stage-name-1').click();
    await p.keyboard.type('Discoverycall');
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('Space');
    await p.keyboard.press('ArrowUp');
    await p.keyboard.press('ArrowDown');
    await expect(p.getByTestId('add-board-stage-name-1').inputValue()).resolves.toBe('Discovery call');
    expect(await draftStages(p), 'arrow keys in a stage name box moved a stage').toEqual(SALES.map((n, i) => (i === 1 ? 'Discovery call' : n)));
    await expect(d.isVisible()).resolves.toBe(true);
    check('Typing in Add board: the board name and a stage name typed key by key keep their spaces and arrow-key edits ("Corporate wellness", "Discovery call"); ArrowUp/ArrowDown in a stage box move no stage');
    await p.getByTestId('add-board-stage-remove-3').click();
    expect(await draftStages(p)).toEqual(['New', 'Discovery call', 'Call booked', 'Won', 'Lost']);
    await p.getByTestId('add-board-add-stage').click();
    expect(await draftStages(p)).toEqual(['New', 'Discovery call', 'Call booked', 'Won', 'Lost', '']);
    const newFocused = await p.getByTestId('add-board-stage-name-5').evaluate((el) => el === document.activeElement);
    tapNotes.push(`Add board: the new stage's box is focused after Add stage: ${newFocused}`);
    // An unnamed stage, then a duplicate name, stop the board being made.
    await p.getByTestId('add-board-create').click();
    await expect(p.getByTestId('add-board-stage-problem').innerText()).resolves.toBe('Every stage needs a name.');
    await expect(p.getByTestId('add-board-stage-name-5').getAttribute('aria-invalid')).resolves.toBe('true');
    await snap(p, 'owner', 'add-board-empty-stage', 'An unnamed stage: "Every stage needs a name." and the box marked');
    await p.getByTestId('add-board-stage-name-5').fill('won');
    await p.getByTestId('add-board-create').click();
    await expect(p.getByTestId('add-board-stage-problem').innerText()).resolves.toBe("Two stages can't have the same name.");
    await snap(p, 'owner', 'add-board-duplicate', 'A second "won": "Two stages can\'t have the same name."');
    expect(Number((await sql.query(`SELECT count(*) FROM pipelines WHERE account_id=$1 AND name='Corporate wellness'`, [people.owner.accountId])).rows[0].count)).toBe(0);
    check('Create with an unnamed stage shows "Every stage needs a name.", with a duplicate (case ignored) "Two stages can\'t have the same name."; nothing is saved');
    await p.getByTestId('add-board-stage-name-5').fill('Onboarding');
    expect(await p.getByTestId('add-board-stage-problem').count()).toBe(0);

    // Keyboard: move Onboarding up to where Won is (Space, ArrowUp..., Space).
    // dnd-kit first scrolls a scrolled-down list on ArrowUp before it moves
    // the row, so press ArrowUp until the row has reached Won's place.
    const scroll = await d.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }));
    tapNotes.push(`Add board on a laptop: dialog scrollTop ${scroll.top}, scrollHeight ${scroll.height}, clientHeight ${scroll.view}`);
    const handle5 = p.getByTestId('add-board-stage-handle-5');
    await handle5.scrollIntoViewIfNeeded();
    // Which keys reach the page's bubble phase. The drag takes its keys on
    // the document's capture phase and stops them there, so during the drag
    // none should get this far.
    await p.evaluate(() => {
      const w = window as unknown as { __keys: string[] };
      w.__keys = [];
      document.addEventListener('keydown', (e) => w.__keys.push(e.code));
    });
    const live = () => p.evaluate(() => document.querySelector('[id^="DndLiveRegion"]')?.textContent ?? '(no live region)');
    await handle5.focus();
    await p.keyboard.press('Space');
    await p.waitForTimeout(300);
    const pressed = await handle5.getAttribute('aria-pressed');
    const pickedUp = await live();
    // From here on the drag owns the keys: none should reach the page.
    await p.evaluate(() => ((window as unknown as { __keys: string[] }).__keys = []));
    let presses = 0;
    for (; presses < 4; presses++) {
      // The dragged row has passed Won once it sits above Won's (shifted) row.
      const dragged = (await p.getByTestId('add-board-stage-5').boundingBox())!.y;
      const won = (await p.getByTestId('add-board-stage-3').boundingBox())!.y;
      if (dragged < won - 5) break;
      await p.keyboard.press('ArrowUp');
      await p.waitForTimeout(350);
    }
    const moved = await live();
    await p.keyboard.press('Space');
    await p.waitForTimeout(300);
    const reached = await p.evaluate(() => (window as unknown as { __keys: string[] }).__keys.join(' '));
    tapNotes.push(`Add board keyboard reorder: after Space the handle's aria-pressed=${pressed}, live region "${pickedUp}"; ArrowUp pressed ${presses} times, live region then "${moved}"; keys that reached the document: ${reached || 'none'}`);
    expect(await draftStages(p), 'keyboard reorder (Space, ArrowUp, Space on the drag handle)').toEqual(AFTER_KEYBOARD);
    // The keys stayed with the drag: the dialog is still open, nothing reached the page.
    await expect(d.isVisible()).resolves.toBe(true);
    expect(reached, 'keys that reached the page during the drag').toBe('');
    check(`Keyboard reorder (focus the handle, Space, ArrowUp x${presses}, Space) moves Onboarding up two places: ${AFTER_KEYBOARD.join(', ')}; no drag key reached the page`);

    // Escape cancels a keyboard drag and leaves the dialog open.
    const handle0 = p.getByTestId('add-board-stage-handle-0');
    await handle0.focus();
    await p.keyboard.press('Space');
    await p.waitForTimeout(250);
    await p.keyboard.press('ArrowDown');
    await p.waitForTimeout(350);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    await expect(d.isVisible(), 'Escape during a drag closed Add board').resolves.toBe(true);
    expect(await draftStages(p), 'Escape during a drag kept the move').toEqual(AFTER_KEYBOARD);
    check('Escape during a keyboard drag in Add board puts the stage back and leaves the dialog open');

    // Mouse: drag Call booked above Discovery call.
    await mouseDrag(p, p.getByTestId('add-board-stage-handle-2'), p.getByTestId('add-board-stage-1'));
    await expect.poll(() => draftStages(p), { timeout: 5_000 }).toEqual(FINAL);
    check(`Mouse drag of Call booked above Discovery call: ${FINAL.join(', ')}`);
    for (const id of ['add-board-create', 'add-board-stage-remove-5']) {
      await expect(cursorOf(p.getByTestId(id)), `${id} cursor`).resolves.toBe('pointer');
    }
    const cursors = await notPointer(p, '[data-testid="add-board-dialog"]');
    tapNotes.push(`Add board dialog, drag handles' cursor: ${[...new Set(cursors.handles.map((h) => h.split(': ').pop()))].join(', ')}`);
    expect(cursors.bad, 'controls in Add board without the hand cursor').toEqual([]);
    check('Hand cursor on the template options, Cancel, Create board, Add stage and each remove button (drag handles show the grab cursor)');
    await d.evaluate((el) => el.scrollTo(0, 0));
    await snap(p, 'owner', 'add-board-edited', `Ready to create "Corporate wellness": ${FINAL.join(', ')}`);

    await p.getByTestId('add-board-create').click();
    await d.waitFor({ state: 'hidden', timeout: 15_000 });
    const newTab = tabs(p).getByRole('tab', { name: /Corporate wellness/ });
    await newTab.waitFor({ timeout: 15_000 });
    corporateId = (await newTab.getAttribute('data-board-id')) ?? '';
    expect(corporateId).toBeTruthy();
    await p.waitForURL((u) => u.searchParams.get('board') === corporateId, { timeout: 15_000 });
    await expect(newTab.getAttribute('aria-selected')).resolves.toBe('true');
    await expect.poll(() => tabNames(p), { timeout: 15_000 }).toEqual(['Opportunity', 'Coaching renewals', 'Corporate wellness']);
    await expect.poll(() => boardStages(p), { timeout: 15_000 }).toEqual(FINAL);
    await expect.poll(() => count(newTab).innerText(), { timeout: 15_000 }).toBe('0');
    const saved = await sql.query(`SELECT name, position, color FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position`, [corporateId]);
    expect(saved.rows.map((r) => r.name)).toEqual(FINAL);
    expect(saved.rows.map((r) => r.position)).toEqual(FINAL.map((_, i) => i));
    const acct = await sql.query(`SELECT account_id, is_enquiries FROM pipelines WHERE id = $1`, [corporateId]);
    expect(acct.rows[0]).toMatchObject({ account_id: people.owner.accountId, is_enquiries: false });
    const corpScroll = await p.getByTestId('pipeline-board').locator('.pipeline-scroll').evaluate((s) => ({
      over: s.scrollWidth - s.clientWidth,
      columns: s.children.length,
    }));
    expect(corpScroll.columns).toBe(6);
    expect(corpScroll.over, 'a six-stage board scrolls sideways at 1440px').toBeLessThanOrEqual(0);
    const corpHeads = await headersInView(p, '[data-testid="pipeline-board"] .pipeline-scroll h3');
    tapNotes.push(`Corporate wellness at 1440px, column headers (left-right px): ${corpHeads.boxes.join('; ')}`);
    expect(corpHeads.inside, `six-stage board column headers outside the window: ${corpHeads.boxes.join('; ')}`).toBe(true);
    // Every column is empty: each says "Drop a card here".
    await expect(p.getByTestId('pipeline-board').getByText('Drop a card here', { exact: true }).count()).resolves.toBe(FINAL.length);
    expect(await p.getByTestId('pipeline-board').getByText(/drop a deal/i).count(), '"Drop a deal" on an empty board').toBe(0);
    const corpWords = await oldWords(p);
    expect(corpWords.pipeline, '"pipeline" on the new board (other than Pipeline value)').toEqual([]);
    expect(corpWords.enquir, '"enquir..." on the new board').toEqual([]);
    check('Empty board: each of the six empty columns says "Drop a card here"; no "pipeline" (other than "Pipeline value") or "enquir..." on the page');
    await snap(p, 'owner', 'corporate-created', 'Corporate wellness created: its tab is open (0 cards) with the stages in the chosen order; all six columns fit, each "Drop a card here"');
    check(`Create board: the dialog closes, a third tab "Corporate wellness" (0) opens with URL ?board=<its id>, columns ${FINAL.join(', ')}, all six fitting at 1440px with the sidebar open (every column header inside the window, no sideways scroll)`);
    check(`Saved in the database: stages ${FINAL.join(', ')} at positions 0-5, on the owner's account, not the Opportunity board`);
    await p.context().close();
  });

  it('still opens an Opportunity card and Edit stages', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: 'Open Karan Mehta', exact: true }).click({ timeout: 20_000 });
    const sheet = p.getByTestId('enquiry-detail');
    await sheet.getByText('Latest messages').first().waitFor({ timeout: 15_000 });
    await sheet.getByText('Hi, I am Karan Mehta').waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'opportunity-card', "Opportunity card opened: Karan's latest message");
    // Words in the sheets opened from /boards (soft: noted, the rest still runs).
    const sheetWords: string[] = [];
    const noteWords = async (where: string, root: string, allow?: RegExp) => {
      const w = await oldWords(p, root, allow);
      for (const hit of [...w.pipeline, ...w.enquir]) sheetWords.push(`${where}: "...${hit}..."`);
    };
    await noteWords('card detail sheet', '[data-testid="enquiry-detail"]');
    await p.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' }).catch(() => {});
    await p.getByTestId('opportunity-add-enquiry').click();
    const addDlg = p.getByRole('dialog');
    await addDlg.getByText('Add card', { exact: true }).first().waitFor({ timeout: 10_000 });
    await noteWords('Opportunity Add card dialog', '[role="dialog"]');
    await snap(p, 'owner', 'opportunity-add-card', 'Opportunity board: Add card dialog');
    await p.keyboard.press('Escape');
    await addDlg.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
    await p.getByTestId('opportunity-edit-stages').click();
    const stages = p.locator('[data-slot="sheet-content"]');
    await stages.getByText('Edit stages').first().waitFor({ timeout: 15_000 });
    // Known leftover, kept on purpose: the Edit stages sheet's "Move its # enquiry to"
    // (moveCardsTo), which click-through.browser.test.ts asserts. Allowed here, noted in the report.
    const moveCardsTo = /Move (?:its|their) \d+ enquir(?:y|ies) to/gi;
    const stagesText = await stages.first().innerText();
    tapNotes.push(
      `Known leftover (allowed, not a failure): the Edit stages sheet's "Move its # enquiry to" (moveCardsTo) still says enquiry, kept because click-through.browser.test.ts asserts it; it shows only when a stage with cards is marked for deletion (${moveCardsTo.test(stagesText) ? 'it was on screen in this run' : 'not on screen in this run'})`,
    );
    moveCardsTo.lastIndex = 0;
    await noteWords('Edit stages sheet', '[data-slot="sheet-content"]', moveCardsTo);
    await snap(p, 'owner', 'opportunity-edit-stages', 'Opportunity board: Edit stages sheet opens');
    await p.keyboard.press('Escape');
    check("Opportunity board: a card's detail sheet opens with the chat, Add card opens its dialog, and Edit stages opens its sheet");
    if (sheetWords.length) check(`FAILED: old wording inside sheets opened on /boards: ${sheetWords.join('; ')}`);
    else check('No "pipeline" (other than "Pipeline value") or "enquir..." in the card sheet, the Add card dialog or the Edit stages sheet');
    expect.soft(sheetWords, 'old wording in sheets opened on /boards').toEqual([]);
    await p.context().close();
  });

  it("names an old 'Enquiries' board Opportunity and keeps a coach's own name", async () => {
    const old = await newPage(people.old);
    await old.goto(`${app()}/boards`);
    await old.getByTestId('opportunity-board').waitFor({ timeout: 20_000 });
    await expect.poll(() => tabNames(old), { timeout: 15_000 }).toEqual(['Opportunity']);
    await snap(old, 'old', 'renamed-opportunity', "A board that was still called 'Enquiries' now shows as Opportunity (only tab)");
    await old.context().close();
    const own = await newPage(people.renamed);
    await own.goto(`${app()}/boards`);
    await own.getByTestId('opportunity-board').waitFor({ timeout: 20_000 });
    await expect.poll(() => tabNames(own), { timeout: 15_000 }).toEqual(['Leads']);
    await snap(own, 'renamed', 'kept-leads', "A board the coach had renamed 'Leads' keeps its name, still first");
    await own.context().close();
    const names = await sql.query(`SELECT a.owner_user_id, p.name FROM pipelines p JOIN accounts a ON a.id = p.account_id WHERE p.is_enquiries AND a.id = ANY($1)`, [[people.owner.accountId, people.old.accountId, people.renamed.accountId]]);
    const byOwner = Object.fromEntries(names.rows.map((r) => [r.owner_user_id, r.name]));
    expect(byOwner[people.owner.id]).toBe('Opportunity');
    expect(byOwner[people.old.id]).toBe('Opportunity');
    expect(byOwner[people.renamed.id]).toBe('Leads');
    check("A fresh account's enquiries board is made as 'Opportunity'; migration 073 renames an old 'Enquiries' board to Opportunity and leaves a renamed one ('Leads') alone; the tab shows that name");
  });

  it('reorders stages by keyboard in Edit board too', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${corporateId}`);
    await p.getByTestId('pipeline-board').locator('h3').first().waitFor({ timeout: 20_000 });
    await p.getByTestId('pipeline-edit-board').click();
    const settings = p.getByRole('dialog');
    await settings.getByText('Edit board').first().waitFor();
    // Add board lives on the tab bar only, not inside Edit board.
    expect(await settings.getByRole('button', { name: /Add board/ }).count(), 'Add board inside Edit board').toBe(0);
    const handles = settings.getByRole('button', { name: 'Drag to reorder' });
    await expect.poll(() => handles.count(), { timeout: 10_000 }).toBe(FINAL.length);
    const editStages = () =>
      handles.evaluateAll((els) => els.map((h) => (h.parentElement?.querySelector('input') as HTMLInputElement | null)?.value ?? ''));
    const row = (i: number) => handles.nth(i).locator('..');
    expect(await editStages()).toEqual(FINAL);
    await p.evaluate(() => {
      const w = window as unknown as { __keys: string[] };
      w.__keys = [];
      document.addEventListener('keydown', (e) => w.__keys.push(e.code));
    });

    // Onboarding (4th) up one place, above Discovery call.
    const moved = ['New', 'Call booked', 'Onboarding', 'Discovery call', 'Won', 'Lost'];
    await handles.nth(3).focus();
    await p.keyboard.press('Space');
    await p.waitForTimeout(300);
    await p.evaluate(() => ((window as unknown as { __keys: string[] }).__keys = []));
    let presses = 0;
    for (; presses < 4; presses++) {
      const dragged = (await row(3).boundingBox())!.y;
      const discovery = (await row(2).boundingBox())!.y;
      if (dragged < discovery - 5) break;
      await p.keyboard.press('ArrowUp');
      await p.waitForTimeout(350);
    }
    await p.keyboard.press('Space');
    await p.waitForTimeout(400);
    const reached = await p.evaluate(() => (window as unknown as { __keys: string[] }).__keys.join(' '));
    tapNotes.push(`Edit board keyboard reorder: ArrowUp pressed ${presses} times; keys that reached the page during the drag: ${reached || 'none'}`);
    expect(await editStages(), 'Edit board keyboard reorder (Space, ArrowUp, Space)').toEqual(moved);
    await expect(settings.isVisible()).resolves.toBe(true);
    expect(reached, 'keys that reached the page during the Edit board drag').toBe('');
    check(`Edit board: keyboard reorder (focus the handle, Space, ArrowUp x${presses}, Space) moves Onboarding above Discovery call; no drag key reached the page; the dialog stays open`);

    // Escape cancels the drag only.
    await handles.nth(0).focus();
    await p.keyboard.press('Space');
    await p.waitForTimeout(250);
    await p.keyboard.press('ArrowDown');
    await p.waitForTimeout(350);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    await expect(settings.isVisible(), 'Escape during a drag closed Edit board').resolves.toBe(true);
    expect(await editStages(), 'Escape during a drag in Edit board kept the move').toEqual(moved);
    check('Edit board: Escape during a keyboard drag puts the stage back and leaves the dialog open');

    // Spaces and arrow keys still type normally in a stage's name box.
    const first = row(0).locator('input');
    await first.click();
    await p.keyboard.press('End');
    await p.keyboard.type('leads');
    for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('Space');
    await p.keyboard.press('ArrowUp');
    await p.keyboard.press('ArrowDown');
    await expect(first.inputValue()).resolves.toBe('New leads');
    const renamed = ['New leads', ...moved.slice(1)];
    expect(await editStages(), 'arrow keys in a stage name box moved a stage').toEqual(renamed);
    await expect(settings.isVisible()).resolves.toBe(true);
    await snap(p, 'owner', 'edit-board-reordered', `Edit board after keyboard reorder and typing: ${renamed.join(', ')}`);
    check('Edit board: typing a space and arrow keys in a stage name box edits the text ("New leads") and moves no stage');

    await settings.getByRole('button', { name: 'Save Changes' }).click();
    await settings.waitFor({ state: 'hidden', timeout: 15_000 });
    await expect.poll(() => boardStages(p), { timeout: 15_000 }).toEqual(renamed);
    const saved = await sql.query(`SELECT name FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position`, [corporateId]);
    expect(saved.rows.map((r) => r.name)).toEqual(renamed);
    await snap(p, 'owner', 'edit-board-saved', `Corporate wellness after Save: ${renamed.join(', ')}`);
    check(`Edit board: Save keeps the new order and name on the board and in the database (${renamed.join(', ')})`);
    await p.context().close();
  });

  it('deletes a board from its settings and lands on a working tab', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${corporateId}`);
    await p.getByTestId('pipeline-board').locator('h3').first().waitFor({ timeout: 20_000 });
    await p.getByTestId('pipeline-edit-board').click();
    const settings = p.getByRole('dialog');
    await settings.getByText('Edit board').first().waitFor();
    await snap(p, 'owner', 'edit-board', 'Edit board for Corporate wellness');
    await settings.getByRole('button', { name: 'Delete board' }).click();
    await settings.getByText('This will archive all cards on this board').waitFor();
    await snap(p, 'owner', 'delete-confirm', 'Delete board asks to confirm');
    await settings.getByRole('button', { name: 'Delete board' }).click();
    await p.waitForURL((u) => u.pathname === '/boards' && !u.searchParams.has('board'), { timeout: 20_000 });
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect.poll(() => tabNames(p), { timeout: 15_000 }).toEqual(['Opportunity', 'Coaching renewals']);
    await expect(oppTab(p).getAttribute('aria-selected')).resolves.toBe('true');
    expect(await p.getByTestId('board-skeleton').count()).toBe(0);
    expect(Number((await sql.query(`SELECT count(*) FROM pipelines WHERE id = $1`, [corporateId])).rows[0].count)).toBe(0);
    await snap(p, 'owner', 'board-deleted', 'After deleting Corporate wellness: back on Opportunity, its tab gone');
    check('Deleting Corporate wellness from Edit board removes it from the database and its tab, and the screen goes to /boards on the Opportunity tab (not stuck loading)');
    await p.context().close();
  });
});

describe('dashboard', () => {
  it("names the Opportunity board on the dashboard's board card and links to it", async () => {
    // Owner (two boards): the card's board picker shows Opportunity first.
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard`);
    const card = p.locator('[data-slot="card"]').filter({ hasText: 'Open deals by stage' });
    await card.waitFor({ timeout: 20_000 });
    const picker = card.locator('[aria-label="Choose a board"]').first();
    await expect.poll(() => picker.innerText().then((t) => t.trim()), { timeout: 20_000 }).toBe('Opportunity');
    const cardText = await card.innerText();
    expect(cardText, 'old names on the dashboard board card').not.toMatch(/Enquiries|enquir|pipeline/i);
    await card.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'dashboard-board-card', 'Dashboard: the Board card shows Opportunity in its board picker');
    await p.context().close();

    // A coach with only the Opportunity board: the card links to it. The
    // dashboard shows its overview cards (not "Get set up") only once the
    // account has a conversation, so give this coach one chat first.
    {
      const oldOwner = people.old.id;
      const oldAcct = people.old.accountId;
      const c = await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [oldOwner, oldAcct, '+919811400099', 'Sana Kapoor']);
      const conv = await sql.query(
        `INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`,
        [oldOwner, oldAcct, c.rows[0].id],
      );
      await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [conv.rows[0].id, 'Hi, I am Sana Kapoor']);
    }
    const q = await newPage(people.old);
    await q.goto(`${app()}/dashboard`);
    const oneCard = q.locator('[data-slot="card"]').filter({ hasText: 'Open deals by stage' });
    await oneCard.waitFor({ timeout: 20_000 });
    // Wait for the overview's data (the card's footer), so the card is the loaded one, not the loading frame.
    await oneCard.getByText('Win rate').first().waitFor({ timeout: 20_000 });
    expect(await q.getByText('Get set up', { exact: true }).count(), 'old coach still sees the Get set up checklist').toBe(0);
    const link = oneCard.getByRole('link', { name: 'Boards', exact: true });
    await link.waitFor({ state: 'visible', timeout: 20_000 });
    const href = (await link.getAttribute('href')) ?? '';
    const theirs = (await sql.query(`SELECT id FROM pipelines WHERE account_id = $1 AND is_enquiries`, [people.old.accountId])).rows[0].id as string;
    tapNotes.push(`Dashboard board card link for a coach with only Opportunity: ${href}`);
    expect(href === '/boards' || href === `/boards?board=${theirs}`, `dashboard card link ${href}`).toBe(true);
    expect(await oneCard.innerText(), 'old names on the dashboard board card').not.toMatch(/Enquiries|enquir|pipeline/i);
    await oneCard.scrollIntoViewIfNeeded();
    await snap(q, 'old', 'dashboard-board-card', `Dashboard (one board): the Board card links to ${href}`);
    await link.click();
    await q.waitForURL((u) => u.pathname === '/boards', { timeout: 20_000 });
    await q.getByTestId('opportunity-board').waitFor({ timeout: 20_000 });
    await expect(oppTab(q).getAttribute('aria-selected')).resolves.toBe('true');
    await expect.poll(() => tabNames(q), { timeout: 15_000 }).toEqual(['Opportunity']);
    check(`Dashboard (English build): the Board card's picker shows "Opportunity" for the owner's enquiries board; for a coach with only that board the card's link is ${href} and opens /boards on the Opportunity tab; no "Enquiries"/"pipeline" in the card`);
    await q.context().close();
  });
});

describe('other roles', () => {
  it('admin sees Add board, Edit board and Edit stages', async () => {
    const p = await newPage(people.admin);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect(p.getByTestId('boards-add-board').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('opportunity-edit-stages').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('opportunity-add-enquiry').isVisible()).resolves.toBe(true);
    await renewalsTab(p).click();
    await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    await expect(p.getByTestId('pipeline-edit-board').isVisible()).resolves.toBe(true);
    await expect(p.getByTestId('pipeline-add-deal').isVisible()).resolves.toBe(true);
    await snap(p, 'admin', 'renewals', 'Admin: Coaching renewals with Edit board, Add card and Add board');
    check('Admin: Add board, Edit stages, Add card (both boards) and Edit board are all shown');
    await p.context().close();
  });

  it('agent sees Boards and their own enquiries; can add cards but not change boards', async () => {
    const p = await newPage(people.agent);
    await p.goto(`${app()}/dashboard`);
    await sidebar(p).locator('nav[aria-busy="false"]').waitFor({ timeout: 20_000 });
    expect(await sidebar(p).locator('a[href="/boards"]').count()).toBeGreaterThan(0);
    await sidebar(p).locator('a[href="/boards"]').first().click();
    await p.waitForURL((u) => u.pathname === '/boards');
    const opp = p.getByTestId('opportunity-board');
    await opp.getByText('Riya Sharma').first().waitFor({ timeout: 20_000 });
    expect(await opp.getByText('Karan Mehta').count()).toBe(0);
    await expect.poll(() => tabNames(p), { timeout: 15_000 }).toEqual(['Opportunity', 'Coaching renewals']);
    await expect.poll(() => count(oppTab(p)).innerText(), { timeout: 15_000 }).toBe('1');
    await expect(p.getByTestId('opportunity-add-enquiry').isVisible()).resolves.toBe(true);
    expect(await p.getByTestId('opportunity-edit-stages').count()).toBe(0);
    expect(await p.getByTestId('boards-add-board').count()).toBe(0);
    const agentOpp = await openCardsSeen(p, opportunityId, true);
    expect(agentOpp.open, `agent's Opportunity tab count vs open cards seen (${agentOpp.seen.join(', ')})`).toBe(1);
    await snap(p, 'agent', 'opportunity', 'Agent: only Riya (their chat), count 1; Add card, no Edit stages, no Add board');
    await renewalsTab(p).click();
    await p.getByTestId('pipeline-board').locator('h3').first().waitFor({ timeout: 20_000 });
    expect(await p.getByTestId('pipeline-edit-board').count()).toBe(0);
    await expect(p.getByTestId('pipeline-add-deal').isVisible()).resolves.toBe(true);
    await settle(p);
    const shown = await count(renewalsTab(p)).innerText();
    const agentRen = await openCardsSeen(p, renewalsId, false);
    expect(Number(shown), `agent's renewals tab count vs open cards seen (${agentRen.seen.join(', ') || 'none'})`).toBe(agentRen.open);
    await snap(p, 'agent', 'renewals', `Agent: Coaching renewals (tab count ${shown}); Add card, no Edit board`);
    check(`Agent: Boards in the menu; Opportunity shows only their own enquiry (count 1); Add card shown on both boards; no Add board, Edit stages or Edit board; each tab count equals the open cards they see (Opportunity 1, renewals ${shown}: ${agentRen.seen.join(', ') || 'no cards'})`);
    await p.context().close();
  });

  it('viewer sees every board but no buttons that change them', async () => {
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/dashboard`);
    await sidebar(p).locator('nav[aria-busy="false"]').waitFor({ timeout: 20_000 });
    expect(await sidebar(p).locator('a[href="/boards"]').count()).toBeGreaterThan(0);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    await expect.poll(() => tabNames(p), { timeout: 15_000 }).toEqual(['Opportunity', 'Coaching renewals']);
    await expect.poll(() => count(renewalsTab(p)).innerText(), { timeout: 15_000 }).toBe('3');
    const viewerRen = await openCardsSeen(p, renewalsId, false);
    expect(viewerRen.open, `viewer's renewals tab count vs open cards seen (${viewerRen.seen.join(', ')})`).toBe(3);
    for (const id of ['boards-add-board', 'pipeline-edit-board', 'pipeline-add-deal']) {
      expect(await p.getByTestId(id).count(), `${id} shown to a viewer`).toBe(0);
    }
    await snap(p, 'viewer', 'renewals', 'Viewer: Coaching renewals with no Edit board, Add card or Add board');
    check('Viewer: Boards in the menu; both tabs; on Coaching renewals no Add board, Edit board or Add card; tab count 3 equals the open cards shown');
    await p.context().close();
  });

  it('viewer can read the Opportunity board', async () => {
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').waitFor({ timeout: 20_000 });
    for (const id of ['boards-add-board', 'opportunity-edit-stages', 'opportunity-add-enquiry', 'pipeline-edit-board']) {
      expect(await p.getByTestId(id).count(), `${id} shown to a viewer`).toBe(0);
    }
    // The viewer should see the same cards as the owner (read-only).
    const loaded = await p
      .getByTestId('opportunity-board')
      .getByText('Karan Mehta')
      .first()
      .waitFor({ timeout: 20_000 })
      .then(() => true, () => false);
    await snap(p, 'viewer', 'opportunity', loaded ? 'Viewer: Opportunity cards, read-only, no Edit stages / Add card / Add board' : 'Viewer: Opportunity board did NOT load its cards');
    expect(loaded, 'viewer sees the Opportunity board cards').toBe(true);
    expect(await p.getByText('Could not load this board').count(), 'load error shown to a viewer').toBe(0);
    await expect.poll(() => count(oppTab(p)).innerText(), { timeout: 15_000 }).toBe('3');
    for (const who of ['Riya Sharma', 'Karan Mehta', 'Neha Rao', 'Meera Iyer']) {
      await p.getByTestId('opportunity-board').getByText(who).first().waitFor({ timeout: 10_000 });
    }
    const viewerOpp = await openCardsSeen(p, opportunityId, true);
    expect(viewerOpp.open, `viewer's Opportunity tab count vs open cards seen (${viewerOpp.seen.join(', ')})`).toBe(3);
    // Read-only: the cards can't be dragged.
    expect(await p.getByTestId('opportunity-board').locator('[data-card-draggable], [aria-roledescription="draggable"]').count(), 'draggable cards for a viewer').toBe(0);
    check('Viewer: Opportunity board loads every card (Riya, Karan, Neha, Meera; tab count 3 = open cards shown), no load error, cards not draggable, no Edit stages, Add card, Edit board or Add board');
    await p.context().close();
  });
  it("viewer in an account with no Opportunity board yet sees its six empty columns", async () => {
    // A fresh account (owner + viewer) whose enquiries board is removed by SQL.
    const owner = await createCoach('Nina Newacct');
    const viewer = await createCoach('Vera Viewer');
    await sql.query(`UPDATE profiles SET account_id=$1, account_role='viewer' WHERE user_id=$2`, [owner.accountId, viewer.id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [viewer.id]);
    viewer.accountId = owner.accountId;
    await sql.query(`DELETE FROM pipelines WHERE account_id = $1 AND is_enquiries`, [owner.accountId]);
    const p = await newPage(viewer);
    await p.goto(`${app()}/boards`);
    const opp = p.getByTestId('opportunity-board');
    await opp.locator('section h2').first().waitFor({ timeout: 20_000 });
    expect(await opp.locator('section h2').allInnerTexts()).toEqual(['New', 'Replied', 'Call booked', 'Payment pending', 'Won', 'Lost']);
    expect(await opp.locator('button[aria-label^="Open "]').count()).toBe(0);
    // Card wording, as on every board: "No cards yet", never "enquiries".
    expect(await opp.getByText('No cards yet', { exact: true }).count()).toBe(1);
    expect(await opp.getByText(/enquir/i).count(), 'enquiry wording on the empty board').toBe(0);
    expect(await p.getByText('Could not load this board').count(), 'load error shown').toBe(0);
    expect(await p.getByTestId('board-skeleton').count()).toBe(0);
    for (const id of ['boards-add-board', 'opportunity-edit-stages', 'opportunity-add-enquiry']) {
      expect(await p.getByTestId(id).count(), `${id} shown to a viewer`).toBe(0);
    }
    const tabsShown = await tabNames(p);
    await snap(p, 'viewer', 'no-board-yet', `Viewer, account with no Opportunity board yet: six empty default columns, no error (tabs: ${tabsShown.join(', ')})`);
    // A viewer opening it makes nothing.
    expect(Number((await sql.query(`SELECT count(*) FROM pipelines WHERE account_id = $1`, [owner.accountId])).rows[0].count)).toBe(0);
    check(`Viewer in an account whose Opportunity board doesn't exist yet: six empty columns (New, Replied, Call booked, Payment pending, Won, Lost), no load error, no buttons, nothing created in the database (tabs: ${tabsShown.join(', ')})`);
    await p.context().close();
  });
});

describe('light mode on a laptop', () => {
  it('shows the board and the Add board dialog in light mode', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect(p.locator('html').getAttribute('data-mode')).resolves.toBe('light');
    await snap(p, 'owner', 'light-opportunity', 'Light mode: Opportunity tab');
    await renewalsTab(p).click();
    await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
    await snap(p, 'owner', 'light-renewals', 'Light mode: Coaching renewals tab');
    await p.getByTestId('boards-add-board').click();
    await dialog(p).waitFor();
    await snap(p, 'owner', 'light-add-board', 'Light mode: Add board dialog');
    check('Light mode: /boards (both tabs) and the Add board dialog');
    await p.context().close();
  });
});

describe('on a phone', () => {
  for (const scheme of ['dark', 'light'] as const) {
    it(`tabs swipe with no scroll bar and nothing to tap is under 44x44 (${scheme})`, async () => {
      const p = await newPage(people.owner, { phone: true, scheme });
      await p.goto(`${app()}/boards`);
      await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
      await expect.poll(() => count(oppTab(p)).innerText(), { timeout: 15_000 }).toBe('3');
      await settle(p);
      // The row that scrolls is the tab list's parent (it also holds Add board).
      const row = await tabs(p).evaluate((el) => {
        const s = el.parentElement as HTMLElement;
        const cs = getComputedStyle(s);
        return {
          scrollbar: cs.scrollbarWidth,
          overflowX: cs.overflowX,
          // Height taken by a scroll bar (borders left out).
          bar: s.offsetHeight - s.clientHeight - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth),
          swipe: s.scrollWidth > s.clientWidth,
        };
      });
      tapNotes.push(`Phone ${scheme}: tab row scrollbar-width ${row.scrollbar}, overflow-x ${row.overflowX}, scroll-bar height ${row.bar}px, swipeable ${row.swipe}`);
      expect(row.scrollbar).toBe('none');
      expect(row.bar).toBe(0);
      expect(['auto', 'scroll']).toContain(row.overflowX);
      // Only <main> scrolls (the frame is pinned), so that's where a board
      // too wide for the phone would show; the document is checked too.
      const sideways = await sidewaysOverflow(p);
      expect(sideways.main, 'board screen scrolls sideways inside <main> on a phone').toBeLessThanOrEqual(0);
      expect(sideways.document, 'page scrolls sideways on a phone').toBeLessThanOrEqual(0);
      const tabHeights = await tabs(p).getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
      expect(Math.min(...tabHeights)).toBeGreaterThanOrEqual(TAP_MIN);
      const small = await smallTargets(p);
      tapNotes.push(`Phone ${scheme}, Opportunity: ${small.length ? small.join('; ') : 'nothing under 44x44'}`);
      await snap(p, 'owner', `phone-${scheme}-opportunity`, `Phone (${scheme}): Opportunity tab, tabs row with no scroll bar`);
      expect(small, 'tap targets under 44x44 on /boards').toEqual([]);

      await renewalsTab(p).tap();
      await p.getByTestId('pipeline-board').getByText('Meera 6-month renewal').waitFor({ timeout: 20_000 });
      await settle(p);
      const smallBoard = await smallTargets(p);
      tapNotes.push(`Phone ${scheme}, Coaching renewals: ${smallBoard.length ? smallBoard.join('; ') : 'nothing under 44x44'}`);
      await snap(p, 'owner', `phone-${scheme}-renewals`, `Phone (${scheme}): Coaching renewals tab`);
      expect(smallBoard, 'tap targets under 44x44 on a board tab').toEqual([]);

      await p.getByTestId('boards-add-board').tap();
      await dialog(p).waitFor();
      await p.waitForTimeout(400);
      const smallDialog = await smallTargets(p, '[data-testid="add-board-dialog"]');
      tapNotes.push(`Phone ${scheme}, Add board dialog: ${smallDialog.length ? smallDialog.join('; ') : 'nothing under 44x44'}`);
      await snap(p, 'owner', `phone-${scheme}-add-board`, `Phone (${scheme}): Add board dialog`);
      const box = (await dialog(p).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width + 1);
      expect(smallDialog, 'tap targets under 44x44 in Add board').toEqual([]);
      // The rest of the dialog, scrolled to the bottom.
      await dialog(p).evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await p.waitForTimeout(300);
      const smallBottom = await smallTargets(p, '[data-testid="add-board-dialog"]');
      await snap(p, 'owner', `phone-${scheme}-add-board-bottom`, `Phone (${scheme}): Add board dialog scrolled to Create board`);
      expect(smallBottom, 'tap targets under 44x44 at the bottom of Add board').toEqual([]);
      check(`Phone 390x844 (${scheme}): tab row swipes with no scroll bar, no sideways page scroll, tabs 44px tall, nothing under 44x44 on Opportunity, Coaching renewals or in Add board`);

      // Edit board on the phone: big enough to tap, and no Add board inside.
      await p.getByTestId('add-board-cancel').tap();
      await dialog(p).waitFor({ state: 'hidden', timeout: 10_000 });
      await p.getByTestId('pipeline-edit-board').tap();
      const settings = p.getByRole('dialog');
      await settings.getByText('Edit board').first().waitFor({ timeout: 10_000 });
      await p.waitForTimeout(400);
      expect(await settings.getByRole('button', { name: /Add board/ }).count(), 'Add board inside Edit board (phone)').toBe(0);
      const smallEdit = await smallTargets(p, '[role="dialog"]');
      tapNotes.push(`Phone ${scheme}, Edit board dialog: ${smallEdit.length ? smallEdit.join('; ') : 'nothing under 44x44'}`);
      await snap(p, 'owner', `phone-${scheme}-edit-board`, `Phone (${scheme}): Edit board for Coaching renewals`);
      const editBox = (await settings.boundingBox())!;
      expect(editBox.x).toBeGreaterThanOrEqual(0);
      expect(editBox.x + editBox.width).toBeLessThanOrEqual(PHONE.width + 1);
      await settings.evaluate((el) => {
        const s = (el.matches('[data-slot="dialog-content"]') ? el : el.querySelector('[data-slot="dialog-content"]')) ?? el;
        s.scrollTo(0, s.scrollHeight);
      });
      await p.waitForTimeout(300);
      const smallEditBottom = await smallTargets(p, '[role="dialog"]');
      tapNotes.push(`Phone ${scheme}, Edit board dialog scrolled down: ${smallEditBottom.length ? smallEditBottom.join('; ') : 'nothing under 44x44'}`);
      await snap(p, 'owner', `phone-${scheme}-edit-board-bottom`, `Phone (${scheme}): Edit board scrolled to Save / Delete board`);
      expect([...new Set([...smallEdit, ...smallEditBottom])], 'tap targets under 44x44 in Edit board on a phone').toEqual([]);
      check(`Phone 390x844 (${scheme}): Edit board fits the screen, has no Add board button, and nothing in it is under 44x44 (top and scrolled to the bottom)`);
      await p.context().close();
    });
  }
});

// ---------------------------------------------------------------------------
// Moving stages by dragging their columns (owners and admins), on the
// Opportunity board and on another board, with the mouse, by touch and
// with the keyboard. Each test puts the stage order back when it ends.
// ---------------------------------------------------------------------------
const OPP_KEYS = ['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost'];
const OPP_NAMES = ['New', 'Replied', 'Call booked', 'Payment pending', 'Won', 'Lost'];

/** stage_key (Opportunity) or name (other boards) → stage id. */
async function stageIds(pipelineId: string): Promise<Record<string, string>> {
  const r = await sql.query(`SELECT id, coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1`, [pipelineId]);
  return Object.fromEntries(r.rows.map((row) => [row.k as string, row.id as string]));
}

/** Stage keys (or names) left to right as saved. */
async function savedOrder(pipelineId: string): Promise<string[]> {
  const r = await sql.query(`SELECT coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position, name`, [pipelineId]);
  return r.rows.map((row) => row.k as string);
}

async function resetOpportunityOrder() {
  await sql.query(`UPDATE pipeline_stages SET position = array_position($2::text[], stage_key) - 1 WHERE pipeline_id = $1`, [opportunityId, OPP_KEYS]);
}

async function resetRenewalsOrder() {
  await sql.query(`UPDATE pipeline_stages SET position = array_position($2::text[], name) - 1 WHERE pipeline_id = $1`, [renewalsId, RENEWALS]);
}

/** Column titles left to right on the Opportunity board. */
const oppColumns = (p: Page) => p.getByTestId('opportunity-board').locator('section h2').allInnerTexts();
const oppColumn = (p: Page, id: string) => p.getByTestId('opportunity-board').locator(`section[data-column-id="${id}"]`);
const boardColumn = (p: Page, id: string) => p.getByTestId('pipeline-board').locator(`[data-column-id="${id}"]`);

/**
 * A point in an empty part of a column: its bottom padding, the empty space
 * under its cards, or its side padding (the first of these on screen). Never
 * a card, a button or the title.
 */
async function emptySpot(p: Page, column: Locator): Promise<{ x: number; y: number }> {
  await column.scrollIntoViewIfNeeded();
  const id = await column.getAttribute('data-column-id');
  const spot = await column.evaluate((col) => {
    const b = col.getBoundingClientRect();
    const bottom = Math.min(b.bottom, window.innerHeight) - 1;
    const cards = [...col.querySelectorAll('[data-card-draggable]')].map((c) => c.getBoundingClientRect().bottom);
    const belowCards = Math.max(b.top + 90, ...cards) + 16;
    const candidates = [
      { x: b.left + b.width / 2, y: b.bottom - 5 },
      { x: b.left + b.width / 2, y: (belowCards + bottom) / 2 },
      { x: b.left + 5, y: b.top + (bottom - b.top) * 0.6 },
    ];
    for (const c of candidates) {
      if (c.y > bottom || c.y < b.top || c.x < 0 || c.x > window.innerWidth) continue;
      const el = document.elementFromPoint(c.x, c.y);
      if (!el || el.closest('[data-column-id]') !== col) continue;
      if (el.closest('[data-card-draggable], button, a[href], input, select, textarea, h2, h3, header')) continue;
      return { x: Math.round(c.x), y: Math.round(c.y) };
    }
    return null;
  });
  expect(spot, `an empty part of column ${id} on screen`).not.toBeNull();
  return spot!;
}

/** Mouse: press at `from`, move past the 5px start, go to `to`, run `during`, release. */
async function mouseColumnDrag(p: Page, from: { x: number; y: number }, to: { x: number; y: number }, during?: () => Promise<void>) {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(from.x + 12, from.y + 2, { steps: 3 });
  await p.mouse.move(to.x, to.y, { steps: 16 });
  await p.waitForTimeout(300);
  if (during) await during();
  await p.mouse.up();
}

/** Mouse: drag a card onto the middle of a column. */
async function mouseCardDrag(p: Page, card: Locator, column: Locator) {
  await card.scrollIntoViewIfNeeded();
  const a = (await card.boundingBox())!;
  const b = (await column.boundingBox())!;
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 4, { steps: 3 });
  await p.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 160), { steps: 16 });
  await p.waitForTimeout(300);
  await p.mouse.up();
}

/** Touch through Chrome's input pipeline (real touchstart/touchmove/touchend, with scrolling). */
async function touchScreen(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x: Math.round(x), y: Math.round(y!) }] });
  return {
    start: (x: number, y: number) => send('touchStart', x, y),
    move: (x: number, y: number) => send('touchMove', x, y),
    end: () => send('touchEnd'),
  };
}

const ghost = (p: Page) => p.getByTestId('column-ghost');

/**
 * The lifted copy mid-drag: whether it is under the pointer at `pt`, its
 * opacity (its own times every element's above and inside it, to its
 * surface) and whether its surface colour is fully opaque.
 */
async function ghostAt(p: Page, pt: { x: number; y: number }) {
  return ghost(p).evaluate((el, pt) => {
    const r = el.getBoundingClientRect();
    let opacity = 1;
    for (let n: Element | null = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
    const lift = el.querySelector('.board-column-ghost');
    const surface = lift?.firstElementChild ?? null;
    for (const n of [lift, surface]) if (n) opacity *= Number(getComputedStyle(n).opacity);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = surface ? getComputedStyle(surface).backgroundColor : 'transparent';
    ctx.fillRect(0, 0, 1, 1);
    const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
    return {
      under: pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom,
      box: `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`,
      opacity: Math.round(opacity * 100) / 100,
      solid: alpha === 255,
    };
  }, pt);
}
type GhostCheck = Awaited<ReturnType<typeof ghostAt>>;

function expectGhostUnder(g: GhostCheck | null, pt: { x: number; y: number }, what: string) {
  expect(g, `${what}: lifted copy on screen`).not.toBeNull();
  expect(g!.under, `${what}: lifted copy (${g!.box}) under the pointer at ${pt.x},${pt.y}`).toBe(true);
  expect(g!.opacity, `${what}: lifted copy is not see-through`).toBe(1);
  expect(g!.solid, `${what}: lifted copy has a solid background`).toBe(true);
}
const indicator = (p: Page, column: Locator) => column.locator('[data-testid="column-drop-indicator"]');

describe('moving stages by dragging their columns', () => {
  it('owner drags New after Replied on Opportunity from an empty part of the column; toast, Undo, saved after a reload', async () => {
    await resetOpportunityOrder();
    const ids = await stageIds(opportunityId);
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await oppColumns(p)).toEqual(OPP_NAMES);
    // Owners see the grab hand and the grip on every column.
    await expect(cursorOf(oppColumn(p, ids.new))).resolves.toBe('grab');
    expect(await p.locator('[data-testid^="column-grip-"]').count()).toBe(6);

    const from = await emptySpot(p, oppColumn(p, ids.new));
    const rb = (await oppColumn(p, ids.replied).boundingBox())!;
    const to = { x: rb.x + rb.width * 0.75, y: rb.y + 80 };
    let mid = { ghost: false, side: null as string | null, faded: '', bodyCursor: '' };
    let lifted: GhostCheck | null = null;
    await mouseColumnDrag(p, from, to, async () => {
      lifted = await ghostAt(p, to).catch(() => null);
      mid = {
        ghost: await ghost(p).isVisible(),
        side: await indicator(p, oppColumn(p, ids.replied)).getAttribute('data-side').catch(() => null),
        faded: await oppColumn(p, ids.new).evaluate((el) => getComputedStyle(el).opacity),
        bodyCursor: await p.evaluate(() => getComputedStyle(document.body).cursor),
      };
      await snap(p, 'owner', 'stage-drag-mid', 'Dragging New (grabbed in an empty part of the column): lifted copy follows the mouse, New fades, accent line on the right of Replied', { settle: false });
    });
    tapNotes.push(`Column drag mid-way: ghost ${mid.ghost}, indicator side ${mid.side}, original opacity ${mid.faded}, body cursor ${mid.bodyCursor}`);
    expect(mid.ghost, 'lifted copy of the column while dragging').toBe(true);
    expect(mid.side, 'drop line on the right of Replied').toBe('after');
    expect(Number(mid.faded)).toBeLessThan(0.5);
    expect(mid.bodyCursor).toBe('grabbing');
    tapNotes.push(`Column drag mid-way, lifted copy: ${JSON.stringify(lifted)}`);
    expectGhostUnder(lifted, to, 'Opportunity, mouse');

    const moved = ['Replied', 'New', 'Call booked', 'Payment pending', 'Won', 'Lost'];
    await expect.poll(() => oppColumns(p), { timeout: 10_000 }).toEqual(moved);
    await p.getByText('New now sits after Replied. Saved for everyone.').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => savedOrder(opportunityId), { timeout: 15_000 }).toEqual(['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost']);
    // The cards went with their column.
    await oppColumn(p, ids.new).getByText('Karan Mehta').first().waitFor();
    await snap(p, 'owner', 'stage-drag-saved', 'Dropped: Replied, New, ...; toast "New now sits after Replied. Saved for everyone." with Undo');
    check('Owner, Opportunity, mouse: grabbing New in an empty part of its column (its bottom padding, not a card, button or the title) and dropping it on the right half of Replied shows a lifted copy, fades New, draws the drop line on the right of Replied and keeps the hand closed; the board becomes Replied, New, Call booked, Payment pending, Won, Lost, the toast says "New now sits after Replied. Saved for everyone." and the database has the new order');

    // Undo puts the old order back, on screen and in the database.
    await p.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await expect.poll(() => oppColumns(p), { timeout: 10_000 }).toEqual(OPP_NAMES);
    await p.getByText('The stages are back in their old order. Saved for everyone.').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => savedOrder(opportunityId), { timeout: 15_000 }).toEqual(OPP_KEYS);
    await snap(p, 'owner', 'stage-drag-undone', 'Undo: New is first again, saved for everyone');
    check('Undo on the toast puts New back first, on the board and in the database');

    // Again, then a reload keeps it.
    const from2 = await emptySpot(p, oppColumn(p, ids.new));
    const rb2 = (await oppColumn(p, ids.replied).boundingBox())!;
    await mouseColumnDrag(p, from2, { x: rb2.x + rb2.width * 0.75, y: rb2.y + 80 });
    await expect.poll(() => savedOrder(opportunityId), { timeout: 15_000 }).toEqual(['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost']);
    await p.reload();
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await expect.poll(() => oppColumns(p), { timeout: 10_000 }).toEqual(moved);
    await snap(p, 'owner', 'stage-drag-reloaded', 'After a reload: Replied, New, ... (the order is saved)');
    check('After moving New after Replied again and reloading, the board still shows Replied, New, Call booked, Payment pending, Won, Lost');

    // A card still moves between stages after a column move.
    await mouseCardDrag(p, p.getByTestId('opportunity-board').locator('[data-card-draggable]', { hasText: 'Karan Mehta' }), oppColumn(p, ids.call_booked));
    await p.getByText('Moved Karan Mehta to Call booked').first().waitFor({ timeout: 15_000 });
    await expect
      .poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE pipeline_id = $1 AND title = 'Karan Mehta'`, [opportunityId])).rows[0].stage_id, { timeout: 15_000 })
      .toBe(ids.call_booked);
    expect(await oppColumns(p), 'a card drag moved a column').toEqual(moved);
    await snap(p, 'owner', 'stage-drag-card-still-moves', 'After the column move a card still drags between stages: Karan Mehta into Call booked');
    check('After the column move, dragging the card Karan Mehta onto Call booked moves the card (database too) and leaves the columns where they are');
    await sql.query(`UPDATE deals SET stage_id = $2, status = 'open', closed_at = NULL WHERE pipeline_id = $1 AND title = 'Karan Mehta'`, [opportunityId, ids.new]);
    await resetOpportunityOrder();
    await p.context().close();
  });

  it('owner drags a stage on another board (Not renewing to the front), and a card still moves after it', async () => {
    await resetRenewalsOrder();
    const ids = await stageIds(renewalsId);
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await p.getByTestId('pipeline-board').getByText('Arjun 12-week renewal').waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await boardStages(p)).toEqual(RENEWALS);
    await expect(cursorOf(boardColumn(p, ids['Not renewing']))).resolves.toBe('grab');
    // Grab the empty "Drop a card here" area of Not renewing.
    const empty = boardColumn(p, ids['Not renewing']).getByText('Drop a card here');
    const eb = (await empty.boundingBox())!;
    const db = (await boardColumn(p, ids['Due soon']).boundingBox())!;
    let side: string | null = null;
    let lifted: GhostCheck | null = null;
    const to = { x: db.x + db.width * 0.2, y: db.y + 90 };
    await mouseColumnDrag(p, { x: eb.x + eb.width / 2, y: eb.y + eb.height / 2 }, to, async () => {
      lifted = await ghostAt(p, to).catch(() => null);
      side = await indicator(p, boardColumn(p, ids['Due soon'])).getAttribute('data-side').catch(() => null);
      await snap(p, 'owner', 'stage-drag-board-mid', 'Coaching renewals: dragging Not renewing by its empty area, drop line on the left of Due soon', { settle: false });
    });
    expect(side, 'drop line on the left of Due soon').toBe('before');
    tapNotes.push(`Coaching renewals drag mid-way, lifted copy: ${JSON.stringify(lifted)}`);
    expectGhostUnder(lifted, to, 'Coaching renewals, mouse');
    const moved = ['Not renewing', 'Due soon', 'Reminded', 'Renewed'];
    await expect.poll(() => boardStages(p), { timeout: 10_000 }).toEqual(moved);
    await p.getByText('Not renewing is now first. Saved for everyone.').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => savedOrder(renewalsId), { timeout: 15_000 }).toEqual(moved);
    await snap(p, 'owner', 'stage-drag-board-saved', 'Coaching renewals: Not renewing is now first; toast with Undo');
    check('Owner, Coaching renewals (not Opportunity), mouse: dragging Not renewing by its empty "Drop a card here" area onto the left half of Due soon makes it first; toast "Not renewing is now first. Saved for everyone."; the database has the new order');

    // Edit board shows the same order.
    await p.getByTestId('pipeline-edit-board').click();
    const settings = p.getByRole('dialog');
    await settings.getByText('Edit board').first().waitFor();
    const handles = settings.getByRole('button', { name: 'Drag to reorder' });
    await expect.poll(() => handles.count(), { timeout: 10_000 }).toBe(4);
    const inDialog = await handles.evaluateAll((els) => els.map((h) => (h.parentElement?.querySelector('input') as HTMLInputElement | null)?.value ?? ''));
    expect(inDialog, 'Edit board shows the order set on the board').toEqual(moved);
    await snap(p, 'owner', 'stage-drag-edit-board', 'Edit board lists the stages in the order set by dragging on the board');
    await p.keyboard.press('Escape');
    await settings.waitFor({ state: 'hidden', timeout: 10_000 });
    check('Edit board lists the stages in the order set on the board (Not renewing, Due soon, Reminded, Renewed)');

    // A card still drags to another stage.
    await mouseCardDrag(p, p.getByTestId('pipeline-board').locator('[data-card-draggable]', { hasText: 'Arjun 12-week renewal' }), boardColumn(p, ids.Reminded));
    await expect
      .poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE pipeline_id = $1 AND title = 'Arjun 12-week renewal'`, [renewalsId])).rows[0].stage_id, { timeout: 15_000 })
      .toBe(ids.Reminded);
    await boardColumn(p, ids.Reminded).getByText('Arjun 12-week renewal').waitFor();
    expect(await boardStages(p), 'a card drag moved a column').toEqual(moved);
    await snap(p, 'owner', 'stage-drag-board-card', 'Coaching renewals: after the column move, Arjun 12-week renewal drags into Reminded');
    check('Coaching renewals: after the column move, dragging the card "Arjun 12-week renewal" onto Reminded moves the card (database too) and no column');
    await sql.query(`UPDATE deals SET stage_id = $2 WHERE pipeline_id = $1 AND title = 'Arjun 12-week renewal'`, [renewalsId, ids['Due soon']]);
    await resetRenewalsOrder();
    await p.context().close();
  });

  it('owner moves a stage with the keyboard, hears each step, and Escape puts it back', async () => {
    await resetOpportunityOrder();
    const ids = await stageIds(opportunityId);
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByTestId('opportunity-board').getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await settle(p);
    const handle = p.getByTestId(`column-handle-${ids.new}`);
    const announcer = p.getByTestId('column-drag-announcer');
    await expect(handle.getAttribute('aria-label')).resolves.toBe('Move stage New');
    await handle.focus();
    await p.keyboard.press('Space');
    await expect.poll(() => announcer.innerText(), { timeout: 5_000 }).toContain('Picked up stage New. It is stage 1 of 6.');
    await expect(handle.getAttribute('aria-pressed')).resolves.toBe('true');
    await p.keyboard.press('ArrowRight');
    await expect.poll(() => oppColumns(p), { timeout: 5_000 }).toEqual(['Replied', 'New', 'Call booked', 'Payment pending', 'Won', 'Lost']);
    await expect.poll(() => announcer.innerText(), { timeout: 5_000 }).toContain('New is now stage 2 of 6.');
    expect(await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid), 'the handle keeps the focus as the column moves').toBe(`column-handle-${ids.new}`);
    // Nothing is saved until it is dropped.
    expect(await savedOrder(opportunityId)).toEqual(OPP_KEYS);
    await snap(p, 'owner', 'stage-keyboard-moving', 'Keyboard: New picked up with Space and moved right with an arrow key (handle shown, column outlined)', { settle: false });
    await p.keyboard.press('Space');
    await p.getByText('New now sits after Replied. Saved for everyone.').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => savedOrder(opportunityId), { timeout: 15_000 }).toEqual(['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost']);
    await expect.poll(() => announcer.innerText(), { timeout: 5_000 }).toContain('Dropped stage New at stage 2 of 6.');
    await snap(p, 'owner', 'stage-keyboard-saved', 'Keyboard: Space dropped New after Replied; saved with a toast');
    check('Keyboard: focusing the hidden handle "Move stage New", Space picks it up ("Picked up stage New. It is stage 1 of 6."), the right arrow moves it ("New is now stage 2 of 6.", the handle keeps the focus, nothing saved yet), Space drops it ("Dropped stage New at stage 2 of 6.") and saves it with the toast');

    // Escape cancels a keyboard move.
    await handle.focus();
    await p.keyboard.press('Space');
    await p.keyboard.press('ArrowLeft');
    await expect.poll(() => oppColumns(p), { timeout: 5_000 }).toEqual(OPP_NAMES);
    await p.keyboard.press('Escape');
    await expect.poll(() => oppColumns(p), { timeout: 5_000 }).toEqual(['Replied', 'New', 'Call booked', 'Payment pending', 'Won', 'Lost']);
    await expect.poll(() => announcer.innerText(), { timeout: 5_000 }).toContain('Move cancelled. New is back in its place.');
    expect(await savedOrder(opportunityId)).toEqual(['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost']);
    check('Keyboard: Space, left arrow, Escape puts New back where it was ("Move cancelled. New is back in its place.") and saves nothing');
    await resetOpportunityOrder();
    await p.context().close();
  });

  for (const role of ['agent', 'viewer'] as const) {
    it(`${role} cannot drag columns: no grab hand, no grip, and a drag does nothing`, async () => {
      await resetOpportunityOrder();
      await resetRenewalsOrder();
      const ids = await stageIds(opportunityId);
      const p = await newPage(people[role]);
      await p.goto(`${app()}/boards`);
      const board = p.getByTestId('opportunity-board');
      await board.getByText('Riya Sharma').first().waitFor({ timeout: 20_000 });
      await settle(p);
      expect(await p.locator('[data-column-draggable]').count(), `${role}: draggable columns`).toBe(0);
      expect(await p.locator('[data-testid^="column-grip-"], [data-testid^="column-handle-"]').count(), `${role}: grip or handle`).toBe(0);
      const cursor = await cursorOf(oppColumn(p, ids.new));
      expect(['grab', 'grabbing']).not.toContain(cursor);
      const from = await emptySpot(p, oppColumn(p, ids.new));
      const rb = (await oppColumn(p, ids.replied).boundingBox())!;
      let ghostSeen = true;
      await mouseColumnDrag(p, from, { x: rb.x + rb.width * 0.75, y: rb.y + 80 }, async () => {
        ghostSeen = await ghost(p).isVisible();
      });
      await p.waitForTimeout(600);
      expect(ghostSeen, `${role}: a column lifted`).toBe(false);
      // Column headers can't be selected, so the drag left no highlight on them.
      const selected = await p.evaluate(() => window.getSelection()?.toString() ?? '');
      tapNotes.push(`${role}: text selected by the column drag: ${JSON.stringify(selected)}`);
      expect(selected, `${role}: the drag selected header text`).not.toMatch(/Replied|You're talking|New|Messaged you/);
      expect(await oppColumns(p)).toEqual(OPP_NAMES);
      expect(await savedOrder(opportunityId)).toEqual(OPP_KEYS);
      await snap(p, 'agent' === role ? 'agent' : 'viewer', `stage-drag-${role}-nothing`, `${role}: dragging a column does nothing, no grab hand`);

      let cardNote = 'no card drag (read only)';
      if (role === 'agent') {
        // Their card drag is as before: Riya (their chat) moves to Replied.
        await mouseCardDrag(p, board.locator('[data-card-draggable]', { hasText: 'Riya Sharma' }), oppColumn(p, ids.replied));
        await expect
          .poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE pipeline_id = $1 AND title = 'Riya Sharma'`, [opportunityId])).rows[0].stage_id, { timeout: 15_000 })
          .toBe(ids.replied);
        expect(await oppColumns(p)).toEqual(OPP_NAMES);
        cardNote = 'their card Riya Sharma still drags to Replied';
        await sql.query(`UPDATE deals SET stage_id = $2 WHERE pipeline_id = $1 AND title = 'Riya Sharma'`, [opportunityId, ids.new]);
      }

      // And on another board.
      const rIds = await stageIds(renewalsId);
      await p.goto(`${app()}/boards?board=${renewalsId}`);
      await p.getByTestId('pipeline-board').locator('h3').first().waitFor({ timeout: 20_000 });
      await settle(p);
      expect(await p.locator('[data-column-draggable]').count()).toBe(0);
      const rFrom = await emptySpot(p, boardColumn(p, rIds['Not renewing']));
      const rb2 = (await boardColumn(p, rIds['Due soon']).boundingBox())!;
      await mouseColumnDrag(p, rFrom, { x: rb2.x + rb2.width * 0.2, y: rb2.y + 90 });
      await p.waitForTimeout(600);
      expect(await boardStages(p)).toEqual(RENEWALS);
      expect(await savedOrder(renewalsId)).toEqual(RENEWALS);
      check(`${role[0].toUpperCase()}${role.slice(1)}: no draggable columns, no grip or keyboard handle, column cursor "${cursor}" (not grab); dragging New onto Replied (Opportunity) and Not renewing onto Due soon (Coaching renewals) changes nothing on screen or in the database; ${cardNote}`);
      await p.context().close();
    });
  }

  it('phone: press and hold a column then drag moves it; a quick swipe scrolls; no arrow buttons; nothing under 44x44', async () => {
    await resetOpportunityOrder();
    const ids = await stageIds(opportunityId);
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/boards`);
    const board = p.getByTestId('opportunity-board');
    await board.getByText('Karan Mehta').first().waitFor({ timeout: 20_000 });
    await settle(p);
    const touch = await touchScreen(p);
    const scroller = board.locator('[data-board-scroll]');
    const scrollLeft = () => scroller.evaluate((el) => Math.round(el.scrollLeft));

    // No arrow buttons on the board.
    expect(await board.getByRole('button', { name: /^Move .* (left|right)$/ }).count(), 'arrow buttons on the board').toBe(0);

    // A quick swipe (well inside the hold time) scrolls the board and moves nothing.
    const first = (await oppColumn(p, ids.new).boundingBox())!;
    const y = first.y + Math.min(first.height - 20, 140);
    const before = await scrollLeft();
    await touch.start(300, y);
    for (let i = 1; i <= 6; i++) await touch.move(300 - i * 40, y);
    await touch.end();
    await p.waitForTimeout(900);
    const after = await scrollLeft();
    tapNotes.push(`Phone quick swipe on the Opportunity board: scrollLeft ${before} -> ${after}`);
    expect(after, 'a quick swipe scrolled the board').toBeGreaterThan(before + 100);
    expect(await oppColumns(p)).toEqual(OPP_NAMES);
    expect(await ghost(p).count()).toBe(0);
    check(`Phone: a quick swipe across the board scrolls it sideways (scrollLeft ${before} to ${after}) and moves no column`);

    // Press and hold Replied, then drag it to the left edge: the board
    // scrolls back by itself and Replied lands before New.
    await oppColumn(p, ids.replied).evaluate((el) => el.scrollIntoView({ inline: 'start', block: 'nearest' }));
    await p.waitForTimeout(700);
    const rb = (await oppColumn(p, ids.replied).boundingBox())!;
    const hold = await emptySpot(p, oppColumn(p, ids.replied));
    await touch.start(hold.x, hold.y);
    await p.waitForTimeout(450);
    await touch.move(hold.x - 2, hold.y);
    await ghost(p).waitFor({ state: 'visible', timeout: 3_000 });
    const liftedAt: GhostCheck[] = [];
    for (let i = 1; i <= 10; i++) {
      const x = hold.x - ((hold.x - 8) * i) / 10;
      await touch.move(x, hold.y);
      if (i === 5) liftedAt.push(await ghostAt(p, { x: Math.round(x), y: hold.y }));
    }
    await p.waitForTimeout(1800);
    // The board has scrolled back under the finger by now.
    liftedAt.push(await ghostAt(p, { x: 8, y: hold.y }));
    await touch.move(7, hold.y);
    await p.waitForTimeout(300);
    const lastLifted = await ghostAt(p, { x: 7, y: hold.y }).catch(() => null);
    const side = await indicator(p, oppColumn(p, ids.new)).getAttribute('data-side').catch(() => null);
    await snap(p, 'owner', 'phone-stage-drag-mid', 'Phone: Replied held, then dragged to the left edge; the board scrolled back and the drop line is on the left of New', { settle: false });
    await touch.end();
    tapNotes.push(`Phone press-and-hold drag: Replied column started at x=${Math.round(rb.x)}, drop line on New: ${side}`);
    tapNotes.push(`Phone drag, lifted copy half-way, after the board scrolled back, at the end: ${JSON.stringify([...liftedAt, lastLifted])}`);
    expect(side, 'drop line on the left of New').toBe('before');
    expectGhostUnder(liftedAt[0], { x: Math.round(hold.x - (hold.x - 8) / 2), y: hold.y }, 'Phone, half-way');
    expectGhostUnder(liftedAt[1], { x: 8, y: hold.y }, 'Phone, after the board scrolled back');
    expectGhostUnder(lastLifted, { x: 7, y: hold.y }, 'Phone, at the end');
    const moved = ['Replied', 'New', 'Call booked', 'Payment pending', 'Won', 'Lost'];
    await expect.poll(() => oppColumns(p), { timeout: 10_000 }).toEqual(moved);
    await p.getByText('Replied is now first. Saved for everyone.').first().waitFor({ timeout: 15_000 });
    await expect.poll(() => savedOrder(opportunityId), { timeout: 15_000 }).toEqual(['replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost']);
    await settle(p);
    expect(await board.getByRole('button', { name: /^Move .* (left|right)$/ }).count(), 'arrow buttons on the board').toBe(0);
    const small = await smallTargets(p);
    tapNotes.push(`Phone after a stage move (toast with Undo on screen): ${small.length ? small.join('; ') : 'nothing under 44x44'}`);
    const undo = p.getByRole('button', { name: 'Undo', exact: true }).first();
    const ub = (await undo.boundingBox())!;
    tapNotes.push(`Phone toast Undo button: ${Math.round(ub.width)}x${Math.round(ub.height)}`);
    await snap(p, 'owner', 'phone-stage-drag-saved', 'Phone: Replied is now first; toast "Replied is now first. Saved for everyone." with a fingertip-sized Undo');
    expect(small, 'tap targets under 44x44 after a stage move on a phone').toEqual([]);
    expect(Math.round(ub.height)).toBeGreaterThanOrEqual(TAP_MIN);
    check('Phone 390x844 (touch): pressing and holding Replied, then dragging it to the left edge, scrolls the board back and drops it before New (drop line on the left of New); the board and database become Replied, New, ...; toast "Replied is now first. Saved for everyone."; no move-left/right buttons on the board; nothing to tap under 44x44, the toast\'s Undo included');
    await resetOpportunityOrder();
    await p.context().close();
  });
});

describe('currency (part 2): the money icon and amounts follow the account currency', () => {
  const BIG = 'Coaching batch, 12 people';
  let bigId = '';
  // A card added from the deal form while the account is on dollars.
  const FOLLOW = 'Nutrition add-on, saved in dollars';
  let followId = '';
  // Every deal's currency in the account before this block, put back after it.
  let savedCurrencies: { id: string; currency: string | null }[] = [];
  const inr = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);
  const fmt = (v: number, code: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(v);
  const icon = (l: Locator) => l.locator('[data-testid="currency-icon"]').first();
  const board = (p: Page) => p.getByTestId('pipeline-board');
  const bigCard = (p: Page) => board(p).locator('button', { hasText: BIG }).first();
  const followCard = (p: Page) => board(p).locator('button', { hasText: FOLLOW }).first();
  const summary = (p: Page) => p.getByTestId('board-summary-value');
  const dealDialog = (p: Page) => p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });

  /** Renewals totals from the database: the board summary (not lost) and the Due soon column. */
  async function renewalTotals(): Promise<{ summary: number; dueSoon: number }> {
    const r = await sql.query(
      `SELECT COALESCE(sum(d.value) FILTER (WHERE d.status <> 'lost'), 0)::numeric AS summary,
              COALESCE(sum(d.value) FILTER (WHERE s.name = 'Due soon'), 0)::numeric AS due
         FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id
        WHERE d.pipeline_id = $1`,
      [renewalsId],
    );
    return { summary: Number(r.rows[0].summary), dueSoon: Number(r.rows[0].due) };
  }

  /** Picks `code` in Settings > Deals & currency as the owner and saves it. */
  async function pickInSettings(p: Page, code: string, label: string) {
    await p.goto(`${app()}/settings?tab=deals`);
    const select = p.getByTestId('settings-currency-select');
    await select.waitFor({ timeout: 20_000 });
    await expect.poll(() => select.isEnabled(), { timeout: 20_000 }).toBe(true);
    const option = await select.locator(`option[value="${code}"]`).innerText();
    expect(option.trim(), `Settings option for ${code}`).toBe(label);
    // The name without its symbol, as the switch notice writes it ("₹ Indian Rupee" -> "Indian Rupee").
    const name = (optionText: string) => optionText.trim().replace(/^\S+\s+/, '');
    const was = await select.inputValue();
    const wasLabel = await select.locator(`option[value="${was}"]`).innerText();
    await select.selectOption(code);
    if (was !== code) {
      const notice = p.getByTestId('settings-currency-switch-notice');
      await expect
        .poll(() => notice.innerText(), { timeout: 5_000 })
        .toBe(`Deals in ${name(wasLabel)} will show in ${name(option)}. Amounts aren't converted.`);
    }
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await p.getByText('Default currency updated').first().waitFor({ timeout: 15_000 });
    await expect
      .poll(async () => (await sql.query(`SELECT default_currency FROM accounts WHERE id = $1`, [people.owner.accountId])).rows[0].default_currency, { timeout: 10_000 })
      .toBe(code);
    return select;
  }

  async function openRenewals(p: Page) {
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await bigCard(p).waitFor({ timeout: 20_000 });
    await summary(p).waitFor({ timeout: 20_000 });
  }

  beforeAll(async () => {
    // Number the screenshots of this part from 70.
    shot = Math.max(shot, 69);
    const acct = people.owner.accountId;
    savedCurrencies = (await sql.query(`SELECT id, currency FROM deals WHERE account_id = $1`, [acct])).rows;
    // Start from dollars, as an account made before migration 075 would be.
    await sql.query(`UPDATE accounts SET default_currency = 'USD' WHERE id = $1`, [acct]);
    const stage = (await sql.query(`SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND name = 'Due soon'`, [renewalsId])).rows[0].id as string;
    const contact = (await sql.query(`SELECT id FROM contacts WHERE account_id = $1 AND name = 'Arjun Nair'`, [acct])).rows[0].id as string;
    bigId = (
      await sql.query(
        `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
         VALUES ($1,$2,$3,$4,$5,$6,120000,'open','INR') RETURNING id`,
        [people.owner.id, acct, contact, renewalsId, stage, BIG],
      )
    ).rows[0].id as string;
  });

  afterAll(async () => {
    // Leave the account as the rest of this file set it up: rupees, no
    // extra cards, every deal back in the currency it had (the switches
    // below relabel them).
    const acct = people.owner.accountId;
    await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);
    await sql.query(`DELETE FROM deals WHERE account_id = $1 AND id = ANY($2::uuid[])`, [acct, [bigId, followId].filter(Boolean)]);
    await sql.query(`DELETE FROM deals WHERE account_id = $1 AND title = $2`, [acct, FOLLOW]);
    for (const d of savedCurrencies) {
      await sql.query(`UPDATE deals SET currency = $2 WHERE id = $1 AND currency IS DISTINCT FROM $2`, [d.id, d.currency]);
    }
  });

  it('a card added from the deal form in dollars follows the switch to rupees (amount not converted)', async () => {
    const p = await newPage(people.owner);
    await openRenewals(p);
    await p.getByTestId('pipeline-add-deal').click();
    const form = dealDialog(p);
    await form.waitFor({ timeout: 15_000 });
    await expect(form.getByTestId('deal-currency-select').inputValue()).resolves.toBe('USD');
    await form.getByPlaceholder('Card title').fill(FOLLOW);
    const contactSelect = form.locator('select').first();
    await contactSelect.locator('option', { hasText: 'Arjun Nair' }).first().waitFor({ state: 'attached', timeout: 15_000 });
    await contactSelect.selectOption({ label: 'Arjun Nair' });
    await form.getByTestId('deal-value-input').fill('4500');
    await form.getByRole('button', { name: 'Add card', exact: true }).click();
    await p.getByText('Card added').first().waitFor({ timeout: 15_000 });
    const saved = () => sql.query(`SELECT id, currency FROM deals WHERE account_id = $1 AND title = $2`, [people.owner.accountId, FOLLOW]);
    await expect.poll(async () => (await saved()).rows.length, { timeout: 10_000 }).toBe(1);
    const row = (await saved()).rows[0];
    followId = row.id as string;
    expect(row.currency, 'saved currency').toBe('USD');
    await expect.poll(() => followCard(p).getByTestId('deal-card-value').innerText(), { timeout: 15_000 }).toBe('$4,500');
    await followCard(p).scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'currency-follow-before', `Coaching renewals in a dollar account: "${FOLLOW}" added from the deal form reads $4,500`);

    await pickInSettings(p, 'INR', '₹ Indian Rupee');
    await snap(p, 'owner', 'currency-follow-settings', 'Settings after saving rupees; before saving, the line under the picker said "Deals in US Dollar will show in Indian Rupee. Amounts aren\'t converted."');
    await openRenewals(p);
    await expect.poll(() => followCard(p).getByTestId('deal-card-value').innerText(), { timeout: 15_000 }).toBe('₹4,500');
    const after = (await sql.query(`SELECT currency, value::numeric AS value FROM deals WHERE id = $1`, [followId])).rows[0];
    expect(after.currency, 'currency after the switch').toBe('INR');
    expect(Number(after.value), 'amount after the switch (not converted)').toBe(4500);
    await followCard(p).scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'currency-follow-after', `After switching the account to rupees: "${FOLLOW}" now reads ₹4,500 (relabelled, not converted)`);
    check(`Currency switch: a card added from the deal form while on dollars ($4,500, saved as USD) reads ₹4,500 after the owner switches the account to rupees; Settings warned "Deals in US Dollar will show in Indian Rupee. Amounts aren't converted." before saving; the amount stayed 4500`);
    await p.context().close();
  });

  it('INR: Settings shows "₹ Indian Rupee"; the board, the deal form and the Dashboard show ₹ with Indian grouping', async () => {
    const p = await newPage(people.owner);
    // Back to dollars first, so this test saves a real change in Settings.
    await sql.query(`UPDATE accounts SET default_currency = 'USD' WHERE id = $1`, [people.owner.accountId]);
    const select = await pickInSettings(p, 'INR', '₹ Indian Rupee');
    expect(await cursorOf(select), 'Settings currency picker cursor').toBe('pointer');
    const options = await select.locator('option').allInnerTexts();
    expect(options[0].trim(), 'first currency offered').toBe('₹ Indian Rupee');
    expect(options, 'every option starts with its symbol').toContain('€ Euro');
    await snap(p, 'owner', 'currency-settings-inr', 'Settings, Deals & currency: "₹ Indian Rupee" picked and saved (was US Dollar); each choice shows its symbol');

    await openRenewals(p);
    const totals = await renewalTotals();
    await expect.poll(() => bigCard(p).getByTestId('deal-card-value').innerText(), { timeout: 15_000 }).toBe('₹1,20,000');
    expect(await board(p).innerText(), 'Due soon column total').toContain(inr(totals.dueSoon));
    await expect(icon(summary(p)).getAttribute('data-currency')).resolves.toBe('INR');
    await expect(icon(summary(p)).getAttribute('data-kind')).resolves.toBe('icon');
    expect(await summary(p).innerText(), 'board summary value').toContain(inr(totals.summary));
    await snap(p, 'owner', 'currency-board-inr', `Coaching renewals in rupees: the card shows ₹1,20,000, Due soon totals ${inr(totals.dueSoon)}, the summary's value tile has the ₹ icon and ${inr(totals.summary)}`);

    await bigCard(p).click();
    const form = dealDialog(p);
    await form.waitFor({ timeout: 15_000 });
    await expect(icon(form).getAttribute('data-currency')).resolves.toBe('INR');
    await expect(icon(form).getAttribute('data-kind')).resolves.toBe('icon');
    await expect(form.getByTestId('deal-currency-select').inputValue()).resolves.toBe('INR');
    await snap(p, 'owner', 'currency-deal-form-inr', 'Deal form for the ₹1,20,000 card: the value box shows the ₹ icon; currency "₹ INR"');
    await p.keyboard.press('Escape');

    await p.goto(`${app()}/dashboard`);
    const tile = p.getByTestId('sales-pipeline-value');
    await tile.waitFor({ timeout: 20_000 });
    await expect(icon(tile).getAttribute('data-currency')).resolves.toBe('INR');
    const value = (await tile.locator('span.text-2xl').innerText()).trim();
    tapNotes.push(`Dashboard open deal value in rupees: ${value}`);
    expect(value, 'Dashboard open deal value in Indian grouping').toMatch(/^₹\d{1,2},\d{2},\d{3}$/);
    await tile.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'currency-dashboard-inr', `Dashboard Sales row: the open deal value tile has the ₹ icon and ${value} (Indian grouping)`);
    check(`Currency INR: Settings lists "₹ Indian Rupee" first (each choice with its symbol, hand cursor) and saves it; on Coaching renewals the ₹1,20,000 card, Due soon total ${inr(totals.dueSoon)} and summary ${inr(totals.summary)} (₹ icon); the deal form shows the ₹ icon and "₹ INR"; the Dashboard's open deal value tile shows the ₹ icon and ${value}`);
    await p.context().close();
  });

  it('EUR: totals, the icon and the cards in rupees switch to €, a new card starts in €', async () => {
    const p = await newPage(people.owner);
    await pickInSettings(p, 'EUR', '€ Euro');
    await openRenewals(p);
    const totals = await renewalTotals();
    await expect.poll(() => icon(summary(p)).getAttribute('data-currency'), { timeout: 15_000 }).toBe('EUR');
    expect(await summary(p).innerText(), 'board summary value in euros').toContain(fmt(totals.summary, 'EUR'));
    expect(await board(p).innerText(), 'Due soon column total in euros').toContain(fmt(totals.dueSoon, 'EUR'));
    // The cards that were in the account's rupees moved to euros with it
    // (relabelled, not converted), so no ₹ card is counted under €.
    await expect.poll(() => bigCard(p).getByTestId('deal-card-value').innerText(), { timeout: 15_000 }).toBe('€120,000');
    await expect(followCard(p).getByTestId('deal-card-value').innerText()).resolves.toBe('€4,500');
    expect(await board(p).innerText(), 'no rupee amount left on the euro board').not.toContain('₹');
    const left = (await sql.query(`SELECT count(*)::int AS n FROM deals WHERE pipeline_id = $1 AND currency IS DISTINCT FROM 'EUR'`, [renewalsId])).rows[0].n;
    expect(left, 'Renewals deals not in EUR after the switch').toBe(0);
    await snap(p, 'owner', 'currency-board-eur', `Coaching renewals after switching to euros: summary ${fmt(totals.summary, 'EUR')} with the € icon, Due soon ${fmt(totals.dueSoon, 'EUR')}; the cards that were in rupees now read €120,000 and €4,500 (no ₹ left)`);

    await p.getByTestId('pipeline-add-deal').click();
    const form = dealDialog(p);
    await form.waitFor({ timeout: 15_000 });
    await expect(icon(form).getAttribute('data-currency')).resolves.toBe('EUR');
    await expect(form.getByTestId('deal-currency-select').inputValue()).resolves.toBe('EUR');
    await snap(p, 'owner', 'currency-deal-form-eur', 'Add card in a euro account: the value box shows the € icon; currency "€ EUR"');
    await p.keyboard.press('Escape');
    check(`Currency EUR: the board summary (${fmt(totals.summary, 'EUR')}) and column totals switch to €, the summary icon is €, the cards that were in rupees now read €120,000 and €4,500 (no ₹ card counted under €), and a new card's form starts on € EUR`);
    await p.context().close();
  });

  it('AED (no drawn icon): the symbol shows as text in the icon spot', async () => {
    const p = await newPage(people.owner);
    await pickInSettings(p, 'AED', 'د.إ UAE Dirham');
    await openRenewals(p);
    const sumIcon = icon(summary(p));
    await expect.poll(() => sumIcon.getAttribute('data-currency'), { timeout: 15_000 }).toBe('AED');
    await expect(sumIcon.getAttribute('data-kind')).resolves.toBe('text');
    await expect(sumIcon.innerText()).resolves.toBe('د.إ');
    const box = (await sumIcon.boundingBox())!;
    tapNotes.push(`AED text symbol in the board summary: ${Math.round(box.width)}x${Math.round(box.height)}px (the icon it replaces is 16x16)`);
    expect(Math.round(box.height), 'text symbol height').toBeGreaterThanOrEqual(12);
    await snap(p, 'owner', 'currency-board-aed', 'Coaching renewals in dirhams: the summary\'s value tile shows "د.إ" as text where the icon goes');

    await p.getByTestId('pipeline-add-deal').click();
    const form = dealDialog(p);
    await form.waitFor({ timeout: 15_000 });
    const formIcon = icon(form);
    await expect(formIcon.getAttribute('data-kind')).resolves.toBe('text');
    await expect(formIcon.innerText()).resolves.toBe('د.إ');
    // The symbol and the typed amount don't overlap. Measured once the
    // form has finished sliding in (the sheet moves 40px in 200ms), both
    // boxes in the same frame: measured apart, mid-slide, the symbol
    // reads up to 15px further right than it ends up.
    const input = form.getByTestId('deal-value-input');
    await settleAnimations(form);
    const m = await input.evaluate((el) => {
      const icon = el.parentElement!.querySelector('[data-testid="currency-icon"]')!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { end: icon.right - box.left, pad: parseFloat(getComputedStyle(el).paddingLeft) };
    });
    tapNotes.push(`Deal form AED symbol ends at ${Math.round(m.end)}px into the box; text starts at ${m.pad}px`);
    expect(m.end, 'symbol ends before the typed amount').toBeLessThanOrEqual(m.pad);
    await snap(p, 'owner', 'currency-deal-form-aed', 'Add card in a dirham account: "د.إ" as text in the value box, with room before the amount');
    await p.keyboard.press('Escape');
    check('Currency AED (no drawn icon): Settings lists "د.إ UAE Dirham"; the board summary and the deal form show "د.إ" as text in the icon spot, as tall as the icon, without overlapping the amount');
    await p.context().close();
  });
});

// ---------------------------------------------------------------------------
// Card drag (part 3): cards keep the order they are dragged into, inside a
// stage and across stages, on every board; press and hold on a phone; the
// keyboard; viewers can't. Screenshots from 90.
// ---------------------------------------------------------------------------
describe('card drag (part 3): cards keep their order inside a stage', () => {
  const EXTRA_DUE = 'Priya 3-month renewal';
  const EXTRA_REMINDED = 'Rohan 6-month renewal';
  let r: Record<string, string> = {};
  let o: Record<string, string> = {};
  const extraIds: string[] = [];
  const liveRegion = (p: Page) => p.locator('[id^="DndLiveRegion"]');
  const heard = async (p: Page) => (await liveRegion(p).allTextContents()).join(' ');

  /** Card titles top to bottom in a stage of an ordinary board, as shown. */
  const shownCards = (p: Page, stageId: string) => boardColumn(p, stageId).locator('h4').allInnerTexts();
  /** Card names top to bottom in a stage of the Opportunity board, as shown. */
  const shownOppCards = (p: Page, stageId: string) =>
    oppColumn(p, stageId)
      .locator('button[aria-label^="Open "]')
      .evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/^Open /, '')));
  /** Card titles top to bottom in a stage, as saved (the app's order: place, newest, id). */
  async function savedCards(stageId: string): Promise<string[]> {
    const res = await sql.query(`SELECT title FROM deals WHERE stage_id = $1 ORDER BY position, created_at DESC, id`, [stageId]);
    return res.rows.map((row) => row.title as string);
  }
  /**
   * Puts a stage's cards in this order (1024 apart), straight in the
   * database, whatever earlier tests left. The stage and the place are
   * set apart: a stage change that keeps the card's old place number puts
   * it at the top (076's trigger), so one UPDATE of both is not enough.
   */
  async function setOrder(stageId: string, titles: string[]) {
    for (const [i, title] of titles.entries()) {
      const where = `account_id = $2 AND title = $3 AND pipeline_id = (SELECT pipeline_id FROM pipeline_stages WHERE id = $1)`;
      await sql.query(`UPDATE deals SET stage_id = $1 WHERE ${where}`, [stageId, people.owner.accountId, title]);
      await sql.query(`UPDATE deals SET position = $4 WHERE ${where}`, [stageId, people.owner.accountId, title, (i + 1) * 1024]);
    }
    expect(await savedCards(stageId), `test setup: order of stage ${stageId}`).toEqual(titles);
  }
  const card = (p: Page, board: 'pipeline-board' | 'opportunity-board', title: string) =>
    p.getByTestId(board).locator('[data-card-draggable]', { hasText: title }).first();
  /** A card's own main button: its one keyboard stop (Space picks it up, Enter opens it). */
  const mainButton = (p: Page, board: 'pipeline-board' | 'opportunity-board', title: string) =>
    card(p, board, title).locator('[data-card-main]');
  /** The column drag's lifted copy: never there during a card drag. */
  const columnGhosts = (p: Page) => p.getByTestId('column-ghost').count();

  /** Mouse: drag a card onto the middle of another card (it takes that card's place). */
  async function mouseOnto(p: Page, from: Locator, onto: Locator, during?: () => Promise<void>) {
    await from.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    const b = (await onto.boundingBox())!;
    const x = a.x + a.width / 2;
    const y = a.y + a.height * 0.7;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 8, y + (b.y < a.y ? -6 : 6), { steps: 3 });
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
    await p.waitForTimeout(350);
    if (during) await during();
    await p.mouse.up();
    await p.waitForTimeout(300);
  }
  type Point = { x: number; y: number };
  /**
   * Phone: press and hold a card (on its lower part, away from its name
   * and menu), then move the finger through `path`. Give `path` as a
   * function when it is read off the page: it is worked out after the
   * card has been scrolled into view, so it matches what is on screen.
   */
  async function touchDrag(p: Page, from: Locator, path: Point[] | (() => Promise<Point[]>), during?: () => Promise<void>) {
    const touch = await touchScreen(p);
    await from.scrollIntoViewIfNeeded();
    const points = typeof path === 'function' ? await path() : path;
    for (const pt of points) expect(pt.y > 0 && pt.y < PHONE.height, `touch point ${Math.round(pt.y)} on screen`).toBe(true);
    const a = (await from.boundingBox())!;
    const start = { x: a.x + a.width * 0.45, y: a.y + a.height * 0.8 };
    await touch.start(start.x, start.y);
    await p.waitForTimeout(450);
    await touch.move(start.x, start.y - 2);
    await p.waitForTimeout(100);
    let last = start;
    for (const pt of points) {
      for (let i = 1; i <= 8; i++) await touch.move(last.x + ((pt.x - last.x) * i) / 8, last.y + ((pt.y - last.y) * i) / 8);
      last = pt;
      await p.waitForTimeout(150);
    }
    if (during) await during();
    await touch.end();
    await p.waitForTimeout(400);
  }
  async function auditFor(dealId: string, since: string) {
    const res = await sql.query(`SELECT action, changes FROM audit_log WHERE record_table = 'deals' AND record_id = $1 AND occurred_at >= $2 ORDER BY id`, [dealId, since]);
    return res.rows as { action: string; changes: Record<string, unknown> }[];
  }
  const dealId = async (title: string) =>
    (await sql.query(`SELECT id FROM deals WHERE account_id = $1 AND title = $2`, [people.owner.accountId, title])).rows[0].id as string;
  const dbNow = async () => (await sql.query(`SELECT clock_timestamp()::text AS t`)).rows[0].t as string;

  beforeAll(async () => {
    // Number the screenshots of this part from 90.
    shot = Math.max(shot, 89);
    await resetOpportunityOrder();
    await resetRenewalsOrder();
    r = await stageIds(renewalsId);
    o = await stageIds(opportunityId);
    const acct = people.owner.accountId;
    const contact = (await sql.query(`SELECT id FROM contacts WHERE account_id = $1 AND name = 'Arjun Nair'`, [acct])).rows[0].id as string;
    for (const [title, stage] of [
      [EXTRA_DUE, r['Due soon']],
      [EXTRA_REMINDED, r.Reminded],
    ] as const) {
      extraIds.push(
        (
          await sql.query(
            `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
             VALUES ($1,$2,$3,$4,$5,$6,4999,'open','INR') RETURNING id`,
            [people.owner.id, acct, contact, renewalsId, stage, title],
          )
        ).rows[0].id as string,
      );
    }
  });

  afterAll(async () => {
    // Leave the boards as the rest of this file set them up.
    await sql.query(`DELETE FROM deals WHERE id = ANY($1::uuid[])`, [extraIds]);
    await sql.query(`UPDATE deals SET stage_id = $2 WHERE pipeline_id = $1 AND title IN ('Arjun 12-week renewal', 'Karan monthly renewal')`, [renewalsId, r['Due soon']]);
    await sql.query(`UPDATE deals SET stage_id = $2 WHERE pipeline_id = $1 AND title = 'Meera 6-month renewal'`, [renewalsId, r.Reminded]);
    await sql.query(`UPDATE deals SET stage_id = $2, status = 'open', closed_at = NULL, lost_reason = NULL WHERE pipeline_id = $1 AND title IN ('Riya Sharma', 'Karan Mehta')`, [opportunityId, o.new]);
  });

  it('a new card lands at the top of its stage', async () => {
    // Priya was added last (beforeAll), so the database put it first in Due soon.
    expect((await savedCards(r['Due soon']))[0]).toBe(EXTRA_DUE);
    expect((await savedCards(r.Reminded))[0]).toBe(EXTRA_REMINDED);
    check(`A card added to a stage (here straight into the database, as every way of adding one does) gets the top place in that stage: "${EXTRA_DUE}" tops Due soon, "${EXTRA_REMINDED}" tops Reminded`);
  });

  it('desktop: owner drags a card to the top of its stage; one row saved, logged as a reorder, kept after a reload', async () => {
    await setOrder(r['Due soon'], [EXTRA_DUE, 'Karan monthly renewal', 'Arjun 12-week renewal']);
    const arjun = await dealId('Arjun 12-week renewal');
    const others = async () =>
      (await sql.query(`SELECT title, position, updated_at::text AS u FROM deals WHERE stage_id = $1 AND id <> $2 ORDER BY title`, [r['Due soon'], arjun])).rows;
    const othersBefore = await others();
    const arjunUpdated = (await sql.query(`SELECT updated_at::text AS u FROM deals WHERE id = $1`, [arjun])).rows[0].u as string;
    const since = await dbNow();

    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await card(p, 'pipeline-board', 'Arjun 12-week renewal').waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await shownCards(p, r['Due soon'])).toEqual([EXTRA_DUE, 'Karan monthly renewal', 'Arjun 12-week renewal']);
    // Owners see the open hand on a card (the card's own button included).
    await expect(cursorOf(card(p, 'pipeline-board', 'Arjun 12-week renewal'))).resolves.toBe('grab');
    await expect(cursorOf(card(p, 'pipeline-board', 'Arjun 12-week renewal').locator('button').first())).resolves.toBe('grab');

    let mid = { bodyCursor: '', overlay: false, ghosts: -1, columnDragging: true };
    await mouseOnto(p, card(p, 'pipeline-board', 'Arjun 12-week renewal'), card(p, 'pipeline-board', EXTRA_DUE), async () => {
      mid = {
        bodyCursor: await p.evaluate(() => getComputedStyle(document.body).cursor),
        overlay: (await p.locator('[data-card-draggable][data-dragging]').count()) === 1,
        ghosts: await columnGhosts(p),
        columnDragging: await p.evaluate(() => document.body.classList.contains('board-column-dragging')),
      };
      await snap(p, 'owner', 'card-drag-mid', 'Coaching renewals (dark): Arjun 12-week renewal dragged up over Priya; the others slide down to make room, the hand is closed', { settle: false });
    });
    expect(mid.bodyCursor, 'closed hand while dragging a card').toBe('grabbing');
    expect(mid.overlay, 'the dragged card is marked as dragging').toBe(true);
    // A card drag is not also a column drag (a card's drag data names its stage).
    expect(mid.ghosts, 'lifted column copies while dragging a card').toBe(0);
    expect(mid.columnDragging, 'the column drag state while dragging a card').toBe(false);
    const want = ['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal'];
    await expect.poll(() => shownCards(p, r['Due soon']), { timeout: 10_000 }).toEqual(want);
    await expect.poll(() => savedCards(r['Due soon']), { timeout: 15_000 }).toEqual(want);
    // Only the moved card was written.
    expect(await others(), 'the other cards in the stage were not rewritten').toEqual(othersBefore);
    const arjunNow = (await sql.query(`SELECT updated_at::text AS u FROM deals WHERE id = $1`, [arjun])).rows[0].u as string;
    expect(arjunNow, 'a move inside a stage leaves "last updated" alone').toBe(arjunUpdated);
    const log = await auditFor(arjun, since);
    expect(log.map((e) => e.action), 'activity log entries for the move').toEqual(['reorder']);
    expect(log[0].changes).toEqual({ stage_id: [r['Due soon'], r['Due soon']] });
    await snap(p, 'owner', 'card-drag-saved', 'Dropped: Arjun 12-week renewal is now first in Due soon');

    await p.reload();
    await card(p, 'pipeline-board', 'Arjun 12-week renewal').waitFor({ timeout: 20_000 });
    await expect.poll(() => shownCards(p, r['Due soon']), { timeout: 10_000 }).toEqual(want);
    await snap(p, 'owner', 'card-drag-reloaded', 'After a reload: Arjun 12-week renewal is still first (saved for the team)');
    check(`Owner, Coaching renewals, mouse: cards show the open hand (body "grabbing" while dragging); dragging "Arjun 12-week renewal" from the bottom of Due soon onto the top card puts it first (${want.join(', ')}) on screen and in the database; only that card was written (the others' places and times unchanged), its "last updated" time stayed, the activity log has one "reorder" entry with the stage it stayed in and no "update" entry; a reload shows the same order`);
    await p.context().close();
  });

  it('desktop: a card dragged to another stage lands where it is dropped, not at the top', async () => {
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal']);
    await setOrder(r.Reminded, [EXTRA_REMINDED, 'Meera 6-month renewal']);
    const karan = await dealId('Karan monthly renewal');
    const since = await dbNow();
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await card(p, 'pipeline-board', 'Meera 6-month renewal').waitFor({ timeout: 20_000 });
    await settle(p);
    // Onto the top part of Meera: Karan goes between Rohan and Meera.
    const target = card(p, 'pipeline-board', 'Meera 6-month renewal');
    const from = card(p, 'pipeline-board', 'Karan monthly renewal');
    const a = (await from.boundingBox())!;
    const b = (await target.boundingBox())!;
    await p.mouse.move(a.x + a.width / 2, a.y + a.height * 0.7);
    await p.mouse.down();
    await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height * 0.7, { steps: 3 });
    await p.mouse.move(b.x + b.width / 2, b.y + b.height * 0.3, { steps: 20 });
    await p.waitForTimeout(400);
    expect(await columnGhosts(p), 'lifted column copies while dragging a card into another stage').toBe(0);
    await snap(p, 'owner', 'card-drag-cross-mid', 'Dragging Karan monthly renewal into Reminded, between Rohan and Meera', { settle: false });
    await p.mouse.up();
    const want = [EXTRA_REMINDED, 'Karan monthly renewal', 'Meera 6-month renewal'];
    await expect.poll(() => savedCards(r.Reminded), { timeout: 15_000 }).toEqual(want);
    await expect.poll(() => shownCards(p, r.Reminded), { timeout: 10_000 }).toEqual(want);
    expect(await shownCards(p, r['Due soon'])).toEqual(['Arjun 12-week renewal', EXTRA_DUE]);
    const log = await auditFor(karan, since);
    expect(log.map((e) => e.action), 'activity log entries for the stage move').toEqual(['update']);
    expect(log[0].changes, 'the stage move is logged from -> to, without the place').toEqual({ stage_id: [r['Due soon'], r.Reminded] });
    await p.waitForTimeout(500);
    expect(await savedOrder(renewalsId), 'a card dropped in another stage moved no column').toEqual(RENEWALS);
    expect(await boardStages(p), 'columns on screen after the card drop').toEqual(RENEWALS);
    await snap(p, 'owner', 'card-drag-cross-saved', 'Karan monthly renewal is in Reminded between Rohan and Meera, where it was dropped');
    check(`Owner, Coaching renewals, mouse: dragging "Karan monthly renewal" from Due soon onto the top part of Meera in Reminded lands it between Rohan and Meera (${want.join(', ')}), on screen and in the database, not at the top; the activity log has one "update" entry with the stage from Due soon to Reminded and nothing about the place; no column was lifted or moved (columns still ${RENEWALS.join(', ')})`);
    await p.context().close();
  });

  it('desktop, Opportunity: a card dropped on Lost at a chosen spot asks why, then lands where it was dropped', async () => {
    // Two enquiries already lost, so there is a spot between them.
    const acct = people.owner.accountId;
    const lost = ['Tara Joshi', 'Isha Menon'];
    for (const [i, name] of lost.entries()) {
      const c = (
        await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [people.owner.id, acct, `+91981140009${i}`, name])
      ).rows[0].id as string;
      extraIds.push(
        (
          await sql.query(
            `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, status, lost_reason, closed_at, currency)
             VALUES ($1,$2,$3,$4,$5,$6,'lost','price', now(), 'INR') RETURNING id`,
            [people.owner.id, acct, c, opportunityId, o.lost, name],
          )
        ).rows[0].id as string,
      );
    }
    await setOrder(o.lost, lost);
    await setOrder(o.new, ['Riya Sharma', 'Karan Mehta']);
    const karan = await dealId('Karan Mehta');
    try {
      const p = await newPage(people.owner);
      await p.goto(`${app()}/boards`);
      await card(p, 'opportunity-board', 'Isha Menon').waitFor({ timeout: 20_000 });
      await settle(p);
      expect(await shownOppCards(p, o.lost)).toEqual(lost);
      // Onto the top part of Isha: between Dev and Isha.
      const from = card(p, 'opportunity-board', 'Karan Mehta');
      const target = card(p, 'opportunity-board', 'Isha Menon');
      await from.scrollIntoViewIfNeeded();
      const a = (await from.boundingBox())!;
      const b = (await target.boundingBox())!;
      await p.mouse.move(a.x + a.width / 2, a.y + a.height * 0.7);
      await p.mouse.down();
      await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height * 0.7, { steps: 3 });
      await p.mouse.move(b.x + b.width / 2, b.y + b.height * 0.3, { steps: 24 });
      await p.waitForTimeout(400);
      await snap(p, 'owner', 'card-drag-lost-mid', 'Opportunity: dragging Karan Mehta into Lost, between Tara Joshi and Isha Menon', { settle: false });
      await p.mouse.up();
      const ask = p.getByRole('dialog').filter({ hasText: "Why didn't Karan Mehta sign up?" });
      await ask.waitFor({ timeout: 10_000 });
      expect(await savedCards(o.new), 'nothing saved before a reason is picked').toEqual(['Riya Sharma', 'Karan Mehta']);
      await ask.getByRole('radio', { name: 'Stopped replying' }).click();
      await snap(p, 'owner', 'card-drag-lost-reason', 'Dropped on Lost: "Why didn\'t Karan Mehta sign up?" with "Stopped replying" picked');
      await ask.getByRole('button', { name: 'Mark as lost' }).click();
      const want = ['Tara Joshi', 'Karan Mehta', 'Isha Menon'];
      await expect.poll(() => savedCards(o.lost), { timeout: 15_000 }).toEqual(want);
      await expect.poll(() => shownOppCards(p, o.lost), { timeout: 10_000 }).toEqual(want);
      const row = (await sql.query(`SELECT status, lost_reason FROM deals WHERE id = $1`, [karan])).rows[0];
      expect(row, 'lost with the reason picked').toEqual({ status: 'lost', lost_reason: 'no_reply' });
      await snap(p, 'owner', 'card-drag-lost-saved', 'Karan Mehta is in Lost between Tara Joshi and Isha Menon, where it was dropped');
      // The "moved to Lost" toast sits under the top bar, not over its buttons.
      const toast = p.locator('[data-sonner-toast]').first();
      if (await toast.count()) {
        const tb = (await toast.boundingBox())!;
        const bar = (await p.locator('header.h-14').boundingBox())!;
        expect(tb.y, 'the toast starts below the top bar').toBeGreaterThanOrEqual(bar.y + bar.height);
      }
      check(`Owner, Opportunity, mouse: dragging "Karan Mehta" onto the top part of "Isha Menon" in Lost asks "Why didn't Karan Mehta sign up?" (nothing saved yet); picking "Stopped replying" and "Mark as lost" saves it lost (reason no_reply) between Tara Joshi and Isha Menon (${want.join(', ')}), on screen and in the database, not at the top`);
      await p.context().close();
    } finally {
      await sql.query(`UPDATE deals SET stage_id = $2, status = 'open', closed_at = NULL, lost_reason = NULL WHERE id = $1`, [karan, o.new]);
    }
  });

  it('keyboard: Space on a card picks it up, an arrow key moves it, Space drops it; Escape puts it back; Enter opens it', async () => {
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal']);
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    const karan = mainButton(p, 'pipeline-board', 'Karan monthly renewal');
    await karan.waitFor({ timeout: 20_000 });
    await settle(p);
    // One keyboard stop per card: its own button, no focusable wrapper around it.
    const stops = await card(p, 'pipeline-board', 'Karan monthly renewal').evaluate((el) => ({
      wrapper: el.hasAttribute('tabindex') || el.hasAttribute('role'),
      inside: el.querySelectorAll('button, a[href], input, select, textarea, [tabindex]').length,
      main: el.querySelector('[data-card-main]')?.tagName ?? '',
      described: !!el.querySelector('[data-card-main]')?.getAttribute('aria-describedby'),
    }));
    expect(stops, 'the card is one keyboard stop: its own button, with the drag hint').toEqual({ wrapper: false, inside: 1, main: 'BUTTON', described: true });
    await karan.focus();
    await p.keyboard.press('Space');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Picked up card Karan monthly renewal.');
    expect(await p.getByRole('dialog').count(), 'Space picked the card up without opening it').toBe(0);
    await p.keyboard.press('ArrowUp');
    await p.waitForTimeout(400);
    await snap(p, 'owner', 'card-keyboard-moving', 'Keyboard: Karan monthly renewal picked up with Space and moved up one place with the arrow key', { settle: false });
    await expect
      .poll(() => heard(p), { timeout: 5_000, message: 'the up arrow moved the card' })
      .toContain('Karan monthly renewal is now in Due soon, place 2 of 3.');
    // Nothing is saved until it is dropped.
    expect(await savedCards(r['Due soon'])).toEqual(['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal']);
    await p.keyboard.press('Space');
    const want = ['Arjun 12-week renewal', 'Karan monthly renewal', EXTRA_DUE];
    await expect.poll(() => savedCards(r['Due soon']), { timeout: 15_000 }).toEqual(want);
    await expect.poll(() => shownCards(p, r['Due soon']), { timeout: 10_000 }).toEqual(want);
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Dropped Karan monthly renewal in Due soon, place 2 of 3.');
    await p.waitForTimeout(400);
    expect(await p.getByRole('dialog').count(), 'the drop opened nothing').toBe(0);
    await snap(p, 'owner', 'card-keyboard-saved', 'Keyboard: Space dropped Karan monthly renewal in second place, saved');

    // Escape: nothing moves.
    await mainButton(p, 'pipeline-board', 'Karan monthly renewal').focus();
    await p.keyboard.press('Space');
    await p.keyboard.press('ArrowUp');
    await p.waitForTimeout(300);
    await p.keyboard.press('Escape');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Move cancelled. Karan monthly renewal is back in its place.');
    await p.waitForTimeout(500);
    expect(await savedCards(r['Due soon'])).toEqual(want);
    expect(await shownCards(p, r['Due soon'])).toEqual(want);

    // Tab while a card is held puts it back too (the focus doesn't walk
    // off with a card still held), and the next keys are the page's again.
    await mainButton(p, 'pipeline-board', 'Karan monthly renewal').focus();
    await p.keyboard.press('Space');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Picked up card Karan monthly renewal.');
    await p.keyboard.press('ArrowDown');
    await p.waitForTimeout(300);
    await p.keyboard.press('Tab');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Move cancelled. Karan monthly renewal is back in its place.');
    await p.waitForTimeout(500);
    expect(await p.locator('[data-card-draggable][data-dragging]').count(), 'Tab left no card held').toBe(0);
    expect(await savedCards(r['Due soon']), 'Tab saved nothing').toEqual(want);
    expect(await shownCards(p, r['Due soon'])).toEqual(want);

    // Enter opens the card, as on any button, and picks nothing up.
    await mainButton(p, 'pipeline-board', 'Karan monthly renewal').focus();
    await p.keyboard.press('Enter');
    const form = p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });
    await form.waitFor({ timeout: 10_000 });
    await expect
      .poll(() => form.evaluate((el) => [...el.querySelectorAll('input')].some((i) => i.value === 'Karan monthly renewal')), { timeout: 10_000 })
      .toBe(true);
    expect(await p.locator('[data-card-draggable][data-dragging]').count(), 'Enter picked nothing up').toBe(0);
    await snap(p, 'owner', 'card-keyboard-enter-opens', 'Keyboard: Enter on Karan monthly renewal opens the card');
    await p.keyboard.press('Escape');
    expect(await savedCards(r['Due soon'])).toEqual(want);
    check('Keyboard, Coaching renewals: each card is one tab stop (its own button, with the drag hint; no focusable wrapper); Space picks it up ("Picked up card Karan monthly renewal.", nothing opens), the up arrow moves it ("... is now in Due soon, place 2 of 3.", nothing saved yet), Space drops it ("Dropped ... place 2 of 3.") and saves it without opening it; Space, up arrow, Escape says "Move cancelled. Karan monthly renewal is back in its place." and changes nothing; Space, down arrow, Tab cancels the same way (no card left held, nothing saved); Enter opens the card and picks nothing up');
    await p.context().close();
  });

  it('keyboard: the right arrow takes a card into the next stage at its height; the up arrow on a top card, and left on the first stage, go nowhere', async () => {
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal']);
    await setOrder(r.Reminded, [EXTRA_REMINDED, 'Meera 6-month renewal']);
    const priya = await dealId(EXTRA_DUE);
    const arjun = await dealId('Arjun 12-week renewal');
    const since = await dbNow();
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await mainButton(p, 'pipeline-board', EXTRA_DUE).waitFor({ timeout: 20_000 });
    await settle(p);

    // Priya (second in Due soon) to the right: into Reminded at the same
    // height, between Rohan and Meera, not at the top or the bottom.
    await mainButton(p, 'pipeline-board', EXTRA_DUE).focus();
    await p.keyboard.press('Space');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`Picked up card ${EXTRA_DUE}.`);
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(500);
    await snap(p, 'owner', 'card-keyboard-right-moving', `Keyboard: ${EXTRA_DUE} moved right into Reminded, between Rohan and Meera`, { settle: false });
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`${EXTRA_DUE} is now in Reminded, place 2 of 3.`);
    expect(await savedCards(r['Due soon']), 'nothing saved before the drop').toEqual(['Arjun 12-week renewal', EXTRA_DUE, 'Karan monthly renewal']);
    await p.keyboard.press('Space');
    const reminded = [EXTRA_REMINDED, EXTRA_DUE, 'Meera 6-month renewal'];
    await expect.poll(() => savedCards(r.Reminded), { timeout: 15_000 }).toEqual(reminded);
    await expect.poll(() => shownCards(p, r.Reminded), { timeout: 10_000 }).toEqual(reminded);
    expect(await savedCards(r['Due soon'])).toEqual(['Arjun 12-week renewal', 'Karan monthly renewal']);
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain(`Dropped ${EXTRA_DUE} in Reminded, place 2 of 3.`);
    const log = await auditFor(priya, since);
    expect(log.map((e) => e.action), 'activity log for the keyboard stage move').toEqual(['update']);
    expect(log[0].changes).toEqual({ stage_id: [r['Due soon'], r.Reminded] });
    await snap(p, 'owner', 'card-keyboard-right-saved', `Keyboard: ${EXTRA_DUE} dropped in Reminded between Rohan and Meera, saved`);

    // Arjun is the top card of the first stage: up and left go nowhere.
    await mainButton(p, 'pipeline-board', 'Arjun 12-week renewal').focus();
    await p.keyboard.press('Space');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Picked up card Arjun 12-week renewal.');
    for (const key of ['ArrowUp', 'ArrowUp', 'ArrowLeft']) {
      await p.keyboard.press(key);
      await p.waitForTimeout(300);
    }
    expect(await heard(p), 'up or left from the top of the first stage moved the card').not.toContain('Arjun 12-week renewal is now in');
    await p.keyboard.press('Space');
    await expect.poll(() => heard(p), { timeout: 5_000 }).toContain('Dropped Arjun 12-week renewal in Due soon, place 1 of 2.');
    await p.waitForTimeout(600);
    expect(await savedCards(r['Due soon'])).toEqual(['Arjun 12-week renewal', 'Karan monthly renewal']);
    expect(await auditFor(arjun, since), 'no move logged for Arjun').toEqual([]);
    expect(await savedOrder(renewalsId), 'no column moved').toEqual(RENEWALS);
    check(`Keyboard, Coaching renewals: "${EXTRA_DUE}" (second in Due soon) with the right arrow goes into Reminded at the same height ("... is now in Reminded, place 2 of 3."), Space drops it there (${reminded.join(', ')}), saved, logged as one stage move; the top card "Arjun 12-week renewal" with up, up, left stays put (no "is now in" line), Space drops it back in place 1 of 2, nothing saved or logged, no column moved`);
    await p.context().close();
  });

  it('phone: press and hold then drag reorders on the Opportunity board; a short tap opens the card', async () => {
    await setOrder(o.new, ['Riya Sharma', 'Karan Mehta']);
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/boards`);
    const karan = card(p, 'opportunity-board', 'Karan Mehta');
    await karan.waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await shownOppCards(p, o.new)).toEqual(['Riya Sharma', 'Karan Mehta']);
    const riyaSpot = async () => {
      const riyaBox = (await card(p, 'opportunity-board', 'Riya Sharma').boundingBox())!;
      return [{ x: riyaBox.x + riyaBox.width * 0.45, y: riyaBox.y + riyaBox.height * 0.4 }];
    };
    await touchDrag(p, karan, riyaSpot, async () => {
      await snap(p, 'owner', 'phone-card-drag-opportunity-mid', 'Phone, Opportunity: Karan Mehta held a quarter of a second, then dragged up over Riya Sharma', { settle: false });
    });
    await expect.poll(() => savedCards(o.new), { timeout: 15_000 }).toEqual(['Karan Mehta', 'Riya Sharma']);
    await expect.poll(() => shownOppCards(p, o.new), { timeout: 10_000 }).toEqual(['Karan Mehta', 'Riya Sharma']);
    await snap(p, 'owner', 'phone-card-drag-opportunity-saved', 'Phone, Opportunity: Karan Mehta is now first in New, saved');
    // No toast for a move inside a stage; and the drop opened nothing.
    expect(await p.getByRole('dialog').count(), 'a drop opened the card').toBe(0);

    // A short tap still opens the card.
    const touch = await touchScreen(p);
    const kb = (await card(p, 'opportunity-board', 'Riya Sharma').boundingBox())!;
    await touch.start(kb.x + kb.width * 0.45, kb.y + kb.height * 0.8);
    await p.waitForTimeout(60);
    await touch.end();
    await p.getByRole('dialog').first().waitFor({ timeout: 10_000 });
    await expect.poll(() => p.getByRole('dialog').first().innerText(), { timeout: 10_000 }).toContain('Riya Sharma');
    await snap(p, 'owner', 'phone-card-tap-opens', 'Phone, Opportunity: a short tap on Riya Sharma opens the card');
    expect(await savedCards(o.new)).toEqual(['Karan Mehta', 'Riya Sharma']);
    check('Phone 390x844 (touch), Opportunity: pressing and holding "Karan Mehta" for a quarter of a second, then dragging it up over "Riya Sharma", puts it first in New on screen and in the database, with no toast and nothing opened; a short tap on "Riya Sharma" opens the card and moves nothing');
    await p.context().close();
  });

  it('phone: press and hold then drag reorders on another board too, and the board scrolls sideways near the edge', async () => {
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', 'Karan monthly renewal', EXTRA_DUE]);
    const p = await newPage(people.owner, { phone: true });
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    const priya = card(p, 'pipeline-board', EXTRA_DUE);
    await priya.waitFor({ timeout: 20_000 });
    await settle(p);
    // Priya is the third card, below the fold on a phone: bring the stage's
    // cards on screen first, then read where Arjun is (after any scroll).
    await card(p, 'pipeline-board', 'Arjun 12-week renewal').evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await p.waitForTimeout(300);
    const arjunSpot = async () => {
      const arjunBox = (await card(p, 'pipeline-board', 'Arjun 12-week renewal').boundingBox())!;
      return [{ x: arjunBox.x + arjunBox.width * 0.45, y: arjunBox.y + arjunBox.height * 0.4 }];
    };
    let ghostsMid = -1;
    await touchDrag(p, priya, arjunSpot, async () => {
      ghostsMid = await columnGhosts(p);
      await snap(p, 'owner', 'phone-card-drag-board-mid', `Phone, Coaching renewals: ${EXTRA_DUE} held, then dragged up over Arjun 12-week renewal`, { settle: false });
    });
    expect(ghostsMid, 'a held card lifted the whole column').toBe(0);
    const want = [EXTRA_DUE, 'Arjun 12-week renewal', 'Karan monthly renewal'];
    await expect.poll(() => savedCards(r['Due soon']), { timeout: 15_000 }).toEqual(want);
    await expect.poll(() => shownCards(p, r['Due soon']), { timeout: 10_000 }).toEqual(want);
    expect(await savedOrder(renewalsId), 'a card drag on a phone moved a column').toEqual(RENEWALS);
    await snap(p, 'owner', 'phone-card-drag-board-saved', `Phone, Coaching renewals: ${EXTRA_DUE} is now first in Due soon`);
    // The page was scrolled to bring the cards on screen: the top bar stays
    // whole at the top (only the page area under it scrolls).
    const topBar = await p.evaluate(() => {
      const bar = document.querySelector('header.h-14');
      const shell = bar?.parentElement ?? null;
      return {
        top: Math.round(bar?.getBoundingClientRect().top ?? -1),
        page: Math.round(document.scrollingElement?.scrollTop ?? 0),
        shell: [shell, shell?.parentElement].map((el) => Math.round(el?.scrollTop ?? 0)).join('/'),
        pageHeight: Math.round(document.scrollingElement?.scrollHeight ?? 0),
        screen: innerHeight,
      };
    });
    tapNotes.push(`Phone, Coaching renewals after scrolling cards into view: top bar at ${topBar.top}px, page scrolled ${topBar.page}px (page ${topBar.pageHeight}px tall, screen ${topBar.screen}px), shell scrolled ${topBar.shell}px`);
    expect(topBar.top, 'the top bar is whole at the top of the screen after scrolling the board into view').toBe(0);
    expect(await p.getByRole('dialog').count(), 'a drop opened the card').toBe(0);

    // A short tap still opens a card on this board too, and moves nothing.
    const tap = await touchScreen(p);
    const ab = (await card(p, 'pipeline-board', 'Arjun 12-week renewal').boundingBox())!;
    await tap.start(ab.x + ab.width * 0.45, ab.y + ab.height * 0.8);
    await p.waitForTimeout(60);
    await tap.end();
    const form = p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });
    await form.waitFor({ timeout: 10_000 });
    await expect
      .poll(() => form.evaluate((el) => [...el.querySelectorAll('input')].some((i) => i.value === 'Arjun 12-week renewal')), { timeout: 10_000 })
      .toBe(true);
    await snap(p, 'owner', 'phone-card-tap-opens-board', 'Phone, Coaching renewals: a short tap on Arjun 12-week renewal opens the card');
    expect(await savedCards(r['Due soon'])).toEqual(want);
    await p.keyboard.press('Escape');
    await form.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
    await expect.poll(() => p.getByRole('dialog').count(), { timeout: 10_000 }).toBe(0);

    // Hold a card and take it to the right edge: the board scrolls by itself.
    const scroller = p.getByTestId('pipeline-board').locator('[data-board-scroll]').first();
    const scrollLeft = () => scroller.evaluate((el) => Math.round(el.scrollLeft));
    await scroller.evaluate((el) => el.scrollTo({ left: 0 }));
    await p.waitForTimeout(400);
    const before = await scrollLeft();
    const karanEdge = async () => {
      const kb = (await card(p, 'pipeline-board', 'Karan monthly renewal').boundingBox())!;
      return [{ x: PHONE.width - 6, y: kb.y + kb.height / 2 }];
    };
    let during = before;
    await touchDrag(p, card(p, 'pipeline-board', 'Karan monthly renewal'), karanEdge, async () => {
      await p.waitForTimeout(1500);
      during = await scrollLeft();
      await snap(p, 'owner', 'phone-card-drag-edge', 'Phone, Coaching renewals: a held card near the right edge scrolls the board to the next stage', { settle: false });
    });
    tapNotes.push(`Phone card drag to the right edge: scrollLeft ${before} -> ${during}`);
    expect(during, 'the board scrolled sideways while a card was held near the edge').toBeGreaterThan(before + 100);
    const karanStage = (await sql.query(`SELECT stage_id FROM deals WHERE id = $1`, [await dealId('Karan monthly renewal')])).rows[0].stage_id as string;
    expect(karanStage, 'the card dropped after the board scrolled is in another stage').not.toBe(r['Due soon']);
    // Where it landed: the stage it was let go over (on screen after the
    // scroll), at the same place on screen as in the database.
    const landedIn = Object.entries(r).find(([, id]) => id === karanStage)?.[0] ?? karanStage;
    const landedSaved = await savedCards(karanStage);
    expect(landedSaved, `the dropped card is saved in ${landedIn}`).toContain('Karan monthly renewal');
    await expect.poll(() => shownCards(p, karanStage), { timeout: 10_000 }).toEqual(landedSaved);
    expect(await shownCards(p, r['Due soon']), 'the dropped card left Due soon on screen').not.toContain('Karan monthly renewal');
    const landedBox = (await boardColumn(p, karanStage).boundingBox())!;
    expect(landedBox.x < PHONE.width && landedBox.x + landedBox.width > 0, `${landedIn} is the column on screen where the card was let go`).toBe(true);
    const landedPlace = landedSaved.indexOf('Karan monthly renewal') + 1;
    await snap(p, 'owner', 'phone-card-drag-edge-saved', `Phone, Coaching renewals: after the edge scroll, Karan monthly renewal is in ${landedIn}, place ${landedPlace} of ${landedSaved.length}`, { number: 116 });
    tapNotes.push(`Phone card drag to the right edge: dropped in ${landedIn}, place ${landedPlace} of ${landedSaved.length}`);
    const small = await smallTargets(p);
    tapNotes.push(`Phone, Coaching renewals after card drags: ${small.length ? small.join('; ') : 'nothing under 44x44'}`);
    expect(small, 'tap targets under 44x44 after card drags on a phone').toEqual([]);
    check(`Phone 390x844 (touch), Coaching renewals: press and hold "${EXTRA_DUE}", drag it over "Arjun 12-week renewal" puts it first in Due soon (screen and database), with no column lifted or moved; a short tap on "Arjun 12-week renewal" opens the card and moves nothing; holding "Karan monthly renewal" near the right edge scrolls the board sideways (scrollLeft ${before} to ${during}) and the drop lands it in the stage on screen where it was let go (${landedIn}, place ${landedPlace}, the same on screen and in the database); nothing to tap under 44x44`);
    await p.context().close();
  });

  it('viewer: cards show the plain arrow, are not draggable, and a drag changes nothing (both boards)', async () => {
    // Karan monthly renewal waits in Renewed so Due soon holds just these two.
    await setOrder(r.Renewed, ['Neha renewed', 'Karan monthly renewal']);
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', EXTRA_DUE]);
    await setOrder(o.new, ['Riya Sharma', 'Karan Mehta']);
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    const arjun = p.getByTestId('pipeline-board').locator('button', { hasText: 'Arjun 12-week renewal' }).first();
    await arjun.waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await p.locator('[data-card-draggable], [aria-roledescription="draggable"]').count(), 'draggable cards for a viewer').toBe(0);
    const cursor = await cursorOf(arjun);
    expect(cursor, 'viewer card cursor').toBe('default');
    const priya = p.getByTestId('pipeline-board').locator('button', { hasText: EXTRA_DUE }).first();
    await mouseOnto(p, priya, arjun);
    await p.waitForTimeout(600);
    expect(await savedCards(r['Due soon'])).toEqual(['Arjun 12-week renewal', EXTRA_DUE]);
    expect(await shownCards(p, r['Due soon'])).toEqual(['Arjun 12-week renewal', EXTRA_DUE]);
    await p.keyboard.press('Escape');
    await snap(p, 'viewer', 'card-drag-viewer-board', 'Viewer, Coaching renewals: plain arrow on cards; dragging one does nothing');

    await p.goto(`${app()}/boards`);
    const riya = p.getByTestId('opportunity-board').locator('[data-tap-surface]', { hasText: 'Riya Sharma' }).first();
    await riya.waitFor({ timeout: 20_000 });
    await settle(p);
    expect(await p.locator('[data-card-draggable], [aria-roledescription="draggable"]').count()).toBe(0);
    const oppCursor = await cursorOf(riya);
    expect(oppCursor, 'viewer Opportunity card cursor').toBe('default');
    const karan = p.getByTestId('opportunity-board').locator('[data-tap-surface]', { hasText: 'Karan Mehta' }).first();
    await mouseOnto(p, karan, riya);
    await p.waitForTimeout(600);
    expect(await savedCards(o.new)).toEqual(['Riya Sharma', 'Karan Mehta']);
    await p.keyboard.press('Escape');
    await snap(p, 'viewer', 'card-drag-viewer-opportunity', 'Viewer, Opportunity: plain arrow on cards; dragging one does nothing');
    check(`Viewer: no draggable cards on either board, card cursor "${cursor}" (Coaching renewals) and "${oppCursor}" (Opportunity), the plain arrow; dragging a card onto another changes nothing on screen or in the database`);
    await p.context().close();
  });

  it('light mode: a card drag on both boards', async () => {
    // Karan monthly renewal waits in Renewed so Due soon holds just these two.
    await setOrder(r.Renewed, ['Neha renewed', 'Karan monthly renewal']);
    await setOrder(r['Due soon'], ['Arjun 12-week renewal', EXTRA_DUE]);
    await setOrder(o.new, ['Riya Sharma', 'Karan Mehta']);
    const p = await newPage(people.owner, { scheme: 'light' });
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    await card(p, 'pipeline-board', EXTRA_DUE).waitFor({ timeout: 20_000 });
    await settle(p);
    await expect(p.locator('html').getAttribute('data-mode')).resolves.toBe('light');
    await mouseOnto(p, card(p, 'pipeline-board', EXTRA_DUE), card(p, 'pipeline-board', 'Arjun 12-week renewal'), async () => {
      await snap(p, 'owner', 'light-card-drag-board-mid', `Light mode, Coaching renewals: dragging ${EXTRA_DUE} up over Arjun 12-week renewal`, { settle: false });
    });
    await expect.poll(() => savedCards(r['Due soon']), { timeout: 15_000 }).toEqual([EXTRA_DUE, 'Arjun 12-week renewal']);
    await snap(p, 'owner', 'light-card-drag-board-saved', `Light mode, Coaching renewals: ${EXTRA_DUE} is now first`);

    await p.goto(`${app()}/boards`);
    await card(p, 'opportunity-board', 'Karan Mehta').waitFor({ timeout: 20_000 });
    await settle(p);
    await mouseOnto(p, card(p, 'opportunity-board', 'Karan Mehta'), card(p, 'opportunity-board', 'Riya Sharma'), async () => {
      await snap(p, 'owner', 'light-card-drag-opportunity-mid', 'Light mode, Opportunity: dragging Karan Mehta up over Riya Sharma', { settle: false });
    });
    await expect.poll(() => savedCards(o.new), { timeout: 15_000 }).toEqual(['Karan Mehta', 'Riya Sharma']);
    await expect.poll(() => shownOppCards(p, o.new), { timeout: 10_000 }).toEqual(['Karan Mehta', 'Riya Sharma']);
    await snap(p, 'owner', 'light-card-drag-opportunity-saved', 'Light mode, Opportunity: Karan Mehta is now first in New');
    check('Light mode, mouse: dragging a card up inside its stage works on Coaching renewals and on Opportunity (screen and database)');
    await p.context().close();
  });

  it('agent: can drag a card they can see into another stage, and it is saved', async () => {
    await setOrder(o.new, ['Riya Sharma', 'Karan Mehta']);
    const riyaId = await dealId('Riya Sharma');
    const since = await dbNow();
    const p = await newPage(people.agent);
    await p.goto(`${app()}/boards`);
    const riya = card(p, 'opportunity-board', 'Riya Sharma');
    await riya.waitFor({ timeout: 20_000 });
    await settle(p);
    // The agent sees only their own enquiry, and may move it.
    expect(await p.getByTestId('opportunity-board').getByText('Karan Mehta').count(), 'Karan Mehta for the agent').toBe(0);
    await expect(cursorOf(riya)).resolves.toBe('grab');
    const target = oppColumn(p, o.replied).locator('[data-card-stage-list]');
    const before = await shownOppCards(p, o.replied);
    const a = (await riya.boundingBox())!;
    const b = (await target.boundingBox())!;
    await p.mouse.move(a.x + a.width / 2, a.y + a.height * 0.7);
    await p.mouse.down();
    await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height * 0.7, { steps: 3 });
    await p.mouse.move(b.x + b.width / 2, b.y + 12, { steps: 24 });
    await p.waitForTimeout(400);
    await snap(p, 'agent', 'card-drag-agent-mid', 'Agent, Opportunity: dragging their enquiry Riya Sharma into Replied; a dashed outline marks where it lands', { settle: false, number: 117 });
    await p.mouse.up();
    await expect.poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE id = $1`, [riyaId])).rows[0].stage_id, { timeout: 15_000 }).toBe(o.replied);
    await expect.poll(() => shownOppCards(p, o.replied), { timeout: 10_000 }).toContain('Riya Sharma');
    expect(await shownOppCards(p, o.new), 'Riya left New on screen').not.toContain('Riya Sharma');
    const log = await auditFor(riyaId, since);
    expect(log.map((e) => e.action), 'activity log for the agent\'s move').toContain('update');
    await snap(p, 'agent', 'card-drag-agent-saved', 'Agent, Opportunity: Riya Sharma is in Replied, saved', { number: 118 });
    check(`Agent (Opportunity, mouse): sees only their own enquiry "Riya Sharma" with the grab hand; dragging it from New into Replied (which held ${before.length} card(s)) saves it in Replied (database, activity log "update") and shows it there`);
    await p.context().close();
    await sql.query(`UPDATE deals SET stage_id = $2 WHERE id = $1`, [riyaId, o.new]);
  });

  it('Add card: a card added with the button under a stage lands at the top of that stage', async () => {
    await setOrder(r.Reminded, [EXTRA_REMINDED, 'Meera 6-month renewal']);
    const title = 'Isha 4-week renewal';
    const p = await newPage(people.owner);
    try {
      await p.goto(`${app()}/boards?board=${renewalsId}`);
      await card(p, 'pipeline-board', 'Meera 6-month renewal').waitFor({ timeout: 20_000 });
      await settle(p);
      await boardColumn(p, r.Reminded).getByRole('button', { name: 'Add card', exact: true }).click();
      const sheet = p.locator('[data-slot="sheet-content"]');
      await sheet.waitFor({ timeout: 10_000 });
      await sheet.getByPlaceholder('Card title').fill(title);
      const contactSelect = sheet.locator('select').first();
      await expect.poll(() => contactSelect.locator('option', { hasText: 'Arjun Nair' }).count(), { timeout: 10_000 }).toBeGreaterThan(0);
      await contactSelect.selectOption({ label: 'Arjun Nair' });
      // The button under Reminded opens the sheet on Reminded.
      const stageSelect = sheet.locator('select').filter({ has: p.locator('option', { hasText: 'Not renewing' }) });
      await expect(stageSelect.inputValue()).resolves.toBe(r.Reminded);
      await sheet.getByRole('button', { name: 'Add card', exact: true }).click();
      await expect.poll(() => savedCards(r.Reminded), { timeout: 15_000 }).toEqual([title, EXTRA_REMINDED, 'Meera 6-month renewal']);
      await sheet.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
      await expect.poll(() => shownCards(p, r.Reminded), { timeout: 10_000 }).toEqual([title, EXTRA_REMINDED, 'Meera 6-month renewal']);
      await snap(p, 'owner', 'card-add-lands-top', `Add card under Reminded: "${title}" is first in Reminded`, { number: 119 });
      check(`Owner, Coaching renewals: the "Add card" button under Reminded opens the sheet on Reminded; adding "${title}" puts it at the top of Reminded, on screen and in the database (${title}, ${EXTRA_REMINDED}, Meera 6-month renewal)`);
    } finally {
      await p.context().close();
      await sql.query(`DELETE FROM deals WHERE account_id = $1 AND title = $2`, [people.owner.accountId, title]);
    }
  });
});

describe('the whole run', () => {
  it('notes why the Spanish tab name is not checked in the browser', () => {
    // The language is fixed when the app is built (NEXT_PUBLIC_APP_LOCALE,
    // src/i18n/request.ts): no cookie or profile setting switches it, so a
    // Spanish session would need a second build. Checked from the catalogue instead.
    // The tab shows Coaching.enquiries.title while the stored name is the default.
    const es = JSON.parse(readFileSync(path.resolve(__dirname, '../../messages/es.json'), 'utf8')) as { Coaching: { enquiries: { title: string } } };
    expect(es.Coaching.enquiries.title).toBe('Oportunidad');
    check('Spanish Opportunity tab: not checked in a browser (the language is chosen at build time by NEXT_PUBLIC_APP_LOCALE, not per session or profile, so it would need a second build); the Spanish title the tab would show is "Oportunidad" (messages/es.json)');
  });

  it('had no uncaught page errors', () => {
    expect(pageErrors).toEqual([]);
    check('No uncaught page errors in any of the runs above');
  });
});
