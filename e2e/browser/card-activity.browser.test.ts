// Card activity (part 4: every card's history), end to end in a real
// Chromium on the production build (fresh Postgres, local AWS fakes).
//
// One account (money in rupees) with an owner, an agent and a viewer.
// On the Opportunity board, Riya Sharma's card comes from a WhatsApp
// enquiry (open_enquiry_for_contact, as the webhook makes it), her chat is
// the agent's and has five messages today. On a second board, "Coaching
// renewals", Arjun's card is added by the owner by hand.
//
// In the browser: the owner drags Riya's card from New to Replied (a real
// mouse drag) and adds a note on her contact; drags Arjun's card from Due
// soon to Reminded and changes its value (₹11,999 to ₹14,999) and notes in
// the card's form. Each card's Activity tab then shows, newest first,
// with who did it: created (from WhatsApp / by hand), the stage move, the
// value with ₹, the notes, and one WhatsApp line for the day with an Open
// chat link. Filter chips narrow it. The agent and the viewer see it; a
// laptop and a phone, dark and light; the loading shimmer, the hand
// cursor, 44px taps on the phone, and uncaught page errors. Every step
// saves a screenshot to e2e-screenshots/card-activity/ with a report.md.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/card-activity.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/card-activity');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = {
  owner: 'Asha Owner',
  agent: 'Ravi Agent',
  viewer: 'Vik Viewer',
};
const RENEWALS = ['Due soon', 'Reminded', 'Renewed', 'Not renewing'];
const ARJUN = 'Arjun 12-week renewal';
const NOTE = 'Asked about the evening batch; call after 7 PM.';
const CARD_NOTES = 'Prefers a 12-week plan with two check-ins a week.';

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let opportunityId = '';
let renewalsId = '';
let riyaDeal = '';
let arjunDeal = '';
let riyaChat = '';
let opp: Record<string, string> = {};
let ren: Record<string, string> = {};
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
      '# Card activity (part 4): browser test',
      '',
      '## Checks',
      ...checks.map((c) => `- ${c}`),
      '',
      '## Notes (tap sizes, cursors)',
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
  if (opts.scheme === 'light') await p.addInitScript(() => localStorage.setItem('wacrm.mode', 'light'));
  return p;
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

const activity = (p: Page) => p.getByTestId('card-activity');
const lines = (p: Page) => activity(p).getByTestId('card-activity-line');
/** Each shown line's text (actor + what happened), top to bottom. */
const lineTexts = (p: Page) => lines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));
const lineKinds = (p: Page) => lines(p).evaluateAll((els) => els.map((e) => e.getAttribute('data-kind') ?? ''));
const filterChip = (p: Page, f: string) => p.getByTestId(`card-activity-filter-${f}`);
const oppCard = (p: Page, name: string) => p.getByTestId('opportunity-board').locator('[data-card-draggable]', { hasText: name }).first();
// [data-card-id]: every card, draggable or not (a viewer's cards can't be dragged).
const boardCard = (p: Page, title: string) => p.getByTestId('pipeline-board').locator('[data-card-id]', { hasText: title }).first();
const oppColumn = (p: Page, id: string) => p.getByTestId('opportunity-board').locator(`section[data-column-id="${id}"]`);
const boardColumn = (p: Page, id: string) => p.getByTestId('pipeline-board').locator(`[data-column-id="${id}"]`);
const inr = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

async function stageIds(pipelineId: string): Promise<Record<string, string>> {
  const r = await sql.query(`SELECT id, coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1`, [pipelineId]);
  return Object.fromEntries(r.rows.map((row) => [row.k as string, row.id as string]));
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

/** Every visible clickable thing under `root` that doesn't show the hand cursor. */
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

/** The phone chip row's scroll position and which edges fade (data-fade-*, mask). */
async function chipFade(p: Page) {
  return activity(p)
    .locator('[role="group"]')
    .first()
    .evaluate((g) => {
      const st = getComputedStyle(g) as unknown as Record<string, string>;
      const r = g.getBoundingClientRect();
      // What a finger lands on in the faded right edge (32px): the middle
      // of the part of a chip that sits in it, when one does.
      const zoneL = r.right - 32;
      const inZone = Array.from(g.querySelectorAll('button'))
        .map((b) => b.getBoundingClientRect())
        .map((b) => ({ l: Math.max(b.left, zoneL), rr: Math.min(b.right, r.right), y: b.top + b.height / 2 }))
        .filter((b) => b.rr - b.l > 2)
        .sort((a, b) => b.rr - b.l - (a.rr - a.l))[0];
      const hit = inZone ? document.elementFromPoint((inZone.l + inZone.rr) / 2, inZone.y) : null;
      return {
        start: g.hasAttribute('data-fade-start'),
        end: g.hasAttribute('data-fade-end'),
        mask: st.maskImage || st.webkitMaskImage || 'none',
        scrollLeft: Math.round(g.scrollLeft),
        max: g.scrollWidth - g.clientWidth,
        edgeHit: !inZone ? 'no chip in the fade' : hit ? (hit.closest('button')?.getAttribute('data-testid') ?? hit.tagName.toLowerCase()) : 'nothing',
      };
    });
}

/** Scroll the chip row to `to` (0 = start, 1 = end, 0.5 = middle) and let the fade catch up. */
async function scrollChips(p: Page, to: number) {
  await activity(p)
    .locator('[role="group"]')
    .first()
    .evaluate((g, f) => g.scrollTo({ left: Math.round((g.scrollWidth - g.clientWidth) * f) }), to);
  await p.waitForTimeout(250);
}

/**
 * Phone chip row: at rest only the right edge fades; part-way both do;
 * at the end only the left. The fade is a mask on the row itself (no
 * overlay), so a tap at the faded edge still lands on a chip.
 */
async function expectChipFade(p: Page, who: Role, scheme: 'dark' | 'light', tag: string) {
  const rest = await chipFade(p);
  notes.push(`Phone chip row (${scheme}, ${tag}) at rest: ${JSON.stringify(rest)}`);
  expect(rest.max, 'the chip row scrolls on a phone').toBeGreaterThan(0);
  expect(rest, 'at rest: right edge fades').toMatchObject({ start: false, end: true });
  expect(rest.mask).toMatch(/linear-gradient/);
  expect(rest.edgeHit, 'a tap at the faded right edge lands on a chip').toMatch(/^card-activity-filter-/);
  await activity(p).locator('[role="group"]').first().scrollIntoViewIfNeeded();
  await snap(p, who, `chips-fade-rest-${scheme}`, `Phone (${scheme}): chip row at rest, right edge fades (more chips that way)`);
  await scrollChips(p, 0.5);
  const mid = await chipFade(p);
  expect(mid, 'part-way: both edges fade').toMatchObject({ start: true, end: true });
  await snap(p, who, `chips-fade-middle-${scheme}`, `Phone (${scheme}): chip row part-way, both edges fade`);
  await scrollChips(p, 1);
  const end = await chipFade(p);
  expect(end, 'at the end: left edge fades').toMatchObject({ start: true, end: false });
  await snap(p, who, `chips-fade-end-${scheme}`, `Phone (${scheme}): chip row at the end, left edge fades, Messages in full`);
  await scrollChips(p, 0);
  const back = await chipFade(p);
  expect(back, 'back at the start').toMatchObject({ start: false, end: true });
  check(
    `Phone (390px, ${scheme}, ${tag}): the chip row fades at the right edge at rest, both edges part-way, the left edge at the end (mask on the row, updates on scroll); a tap at the faded edge lands on a chip (${rest.edgeHit})`,
  );
}

/** Every visible control under `root` smaller than a fingertip. */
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

/** Opens Riya's card on the Opportunity board and its Activity tab; waits for the lines. */
async function openRiyaActivity(p: Page) {
  await p.goto(`${app()}/boards`);
  await p.getByRole('button', { name: 'Open Riya Sharma', exact: true }).click({ timeout: 20_000 });
  const sheet = p.getByTestId('enquiry-detail');
  await sheet.waitFor({ timeout: 15_000 });
  await p.getByTestId('enquiry-tab-activity').click();
  await lines(p).first().waitFor({ timeout: 15_000 });
  return sheet;
}

/** Opens Arjun's card on Coaching renewals and its Activity tab; waits for the lines. */
async function openArjunActivity(p: Page) {
  await p.goto(`${app()}/boards?board=${renewalsId}`);
  await boardCard(p, ARJUN).waitFor({ timeout: 20_000 });
  await settle(p);
  await boardCard(p, ARJUN).locator('button').first().click();
  await p.getByTestId('deal-tab-activity').click({ timeout: 15_000 });
  await lines(p).first().waitFor({ timeout: 15_000 });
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
  opp = await stageIds(opportunityId);

  // Riya: a WhatsApp enquiry. Her chat is the agent's; five messages
  // today (three from her, two replies from the owner).
  const riya = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811500001','Riya Sharma') RETURNING id`, [owner, acct])).rows[0].id as string;
  riyaChat = (
    await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`, [owner, acct, riya, people.agent.id])
  ).rows[0].id as string;
  // Made the way the WhatsApp webhook makes it: no person behind it.
  riyaDeal = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3) AS id`, [acct, riya, riyaChat])).rows[0].id as string;
  expect(riyaDeal, 'enquiry made for Riya').toBeTruthy();
  const msgs: [string, string][] = [
    ['customer', 'Hi, I saw your transformation post'],
    ['agent', 'Hi Riya! Happy to help. What are your goals?'],
    ['customer', 'Lose 6 kg before March'],
    ['customer', 'Do you have evening batches?'],
    ['agent', 'Yes, 7 PM. Shall I book a call?'],
  ];
  for (const [who, text] of msgs) {
    await sql.query(
      `INSERT INTO messages (conversation_id, sender_type, sender_id, sender_name, content_type, content_text, status, created_at)
       VALUES ($1,$2,$3,$4,'text',$5,'delivered', clock_timestamp())`,
      [riyaChat, who, who === 'agent' ? owner : null, who === 'agent' ? NAMES.owner : null, text],
    );
  }

  // A second board, with Arjun's card added by the owner by hand.
  renewalsId = (
    await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Coaching renewals', now() + interval '1 second') RETURNING id`, [owner, acct])
  ).rows[0].id as string;
  for (const [i, name] of RENEWALS.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [renewalsId, name, i]);
  }
  ren = await stageIds(renewalsId);
  const arjun = (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,'+919811500002','Arjun Nair') RETURNING id`, [owner, acct])).rows[0].id as string;
  await sql.query('BEGIN');
  // As the deal form saves it: signed in as the owner (auth.uid()).
  await sql.query(`SELECT set_config('app.user_id', $1, true)`, [owner]);
  arjunDeal = (
    await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
       VALUES ($1,$2,$3,$4,$5,$6,11999,'open','INR') RETURNING id`,
      [owner, acct, arjun, renewalsId, ren['Due soon'], ARJUN],
    )
  ).rows[0].id as string;
  await sql.query('COMMIT');
  await sql.query(
    `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, currency)
     VALUES ($1,$2,$3,$4,$5,'Meera 6-month renewal',24999,'open','INR')`,
    [owner, acct, arjun, renewalsId, ren.Reminded],
  );

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('owner on a laptop (dark)', () => {
  it('Opportunity: drags the card New → Replied and adds a note on the contact', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    const card = oppCard(p, 'Riya Sharma');
    await card.waitFor({ timeout: 20_000 });
    await settle(p);
    await snap(p, 'owner', 'opportunity-before', 'Opportunity board: Riya Sharma in New');
    await dragCard(p, card, oppColumn(p, opp.replied).locator('[data-card-stage-list]'));
    await expect.poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE id = $1`, [riyaDeal])).rows[0].stage_id, { timeout: 15_000 }).toBe(opp.replied);
    await snap(p, 'owner', 'opportunity-dragged', 'Riya Sharma dragged into Replied');

    // A note on her contact, from the Contacts screen.
    await p.goto(`${app()}/contacts`);
    await p.locator('main').getByText('Riya Sharma').first().click({ timeout: 20_000 });
    const detail = p.locator('[data-slot="sheet-content"]').last();
    await detail.getByRole('tab', { name: 'Notes' }).click({ timeout: 15_000 });
    await detail.getByPlaceholder('Write a note...').fill(NOTE);
    await detail.getByRole('button', { name: 'Add Note' }).click();
    await detail.getByText(NOTE).waitFor({ timeout: 15_000 });
    check('Owner dragged Riya Sharma from New to Replied on the Opportunity board (saved) and added a note on her contact from Contacts');
    await p.context().close();
  });

  it('Opportunity: the Activity tab shows the history newest first, with who did it', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: 'Open Riya Sharma', exact: true }).click({ timeout: 20_000 });
    await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
    await snap(p, 'owner', 'opportunity-card-chat', 'Riya Sharma opened: Chat and Activity tabs, Chat first');
    // The loading state: a shimmer shaped like the timeline, no text.
    const release = await holdData(p, 'card_activity');
    await p.getByTestId('enquiry-tab-activity').click();
    await p.getByTestId('card-activity-skeleton').waitFor({ timeout: 15_000 });
    expect(await activity(p).innerText()).not.toMatch(/loading|waking up|please wait/i);
    await snap(p, 'owner', 'activity-loading', 'Activity tab loading: timeline-shaped shimmer, no loading text', { settle: false });
    release();
    await lines(p).first().waitFor({ timeout: 15_000 });
    await p.unrouteAll({ behavior: 'ignoreErrors' });
    check('While the history loads, a timeline-shaped shimmer shows and no loading text');

    const texts = await lineTexts(p);
    notes.push(`Opportunity card, owner, All: ${texts.join(' | ')}`);
    const at = (re: RegExp) => texts.findIndex((t) => re.test(t));
    const chat = at(/^WhatsApp 5 messages, last reply from Asha Owner$/);
    const note = at(/^Asha Owner Owner added a note$/);
    const move = at(/^Asha Owner Owner moved the card from New to Replied$/);
    const created = at(/^System created the card from a WhatsApp message$/);
    expect(chat, 'WhatsApp day line').toBeGreaterThanOrEqual(0);
    expect(note, 'note added').toBeGreaterThanOrEqual(0);
    expect(move, 'stage move').toBeGreaterThanOrEqual(0);
    expect(created, 'created').toBeGreaterThanOrEqual(0);
    // Newest first: the note after the drag, the drag after the chat, the chat after the card was made.
    expect(note).toBeLessThan(move);
    expect(move).toBeLessThan(chat);
    expect(chat).toBeLessThan(created);
    expect(texts.length, 'no other lines (the drag also changed the card\'s place: not shown)').toBe(4);
    await expect(activity(p).getByTestId('card-activity-line').filter({ hasText: 'added a note' }).innerText()).resolves.toContain(NOTE);
    const heading = await activity(p).getByTestId('card-activity-day').first().locator('h3').innerText();
    expect(heading).toMatch(/^today,/i);
    const openChat = activity(p).getByTestId('card-activity-open-chat');
    await expect(openChat.getAttribute('href')).resolves.toBe(`/inbox?c=${riyaChat}`);
    await expect(activity(p).innerText()).resolves.toContain('Everyone who can open this card sees its full history. Nothing here can be edited or deleted.');
    await snap(p, 'owner', 'opportunity-activity-all', 'Riya Sharma, Activity, All: WhatsApp day line, note, stage move, created from WhatsApp');
    check(`Opportunity card, owner: Activity shows, newest first under "${heading}": ${texts.join(' / ')}; the note's text in a box; "Open chat" links to /inbox?c=<chat>; the footer says nobody can edit or delete it; the in-stage place change from the drag is not shown`);

    // Filters.
    const want: Record<string, string[]> = { stage: ['stage'], note: ['note'], message: ['message'], edit: [], call: [] };
    for (const [f, kinds] of Object.entries(want)) {
      await filterChip(p, f).click();
      await expect(filterChip(p, f).getAttribute('aria-pressed')).resolves.toBe('true');
      if (kinds.length) {
        await expect.poll(() => lineKinds(p), { timeout: 10_000 }).toEqual(kinds);
      } else {
        await activity(p).getByTestId('card-activity-empty').waitFor({ timeout: 10_000 });
        expect(await lines(p).count()).toBe(0);
      }
      if (f === 'stage' || f === 'message') await snap(p, 'owner', `opportunity-filter-${f}`, `Filter "${await filterChip(p, f).innerText()}": only those lines`);
    }
    await filterChip(p, 'all').click();
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 10_000 }).toBe(4);
    check('Filters on the Opportunity card: Stage moves shows only the move, Notes only the note, Messages only the WhatsApp line, Edits and Calls say nothing of that kind yet; All brings back all four; the chosen chip is aria-pressed');

    const bad = await notPointer(p, '[data-testid="enquiry-detail"]');
    notes.push(`Clickable items in the Opportunity card sheet without the hand cursor: ${bad.join(', ') || 'none'}`);
    expect(bad, 'no hand cursor').toEqual([]);
    check('Every tab, chip, link and button in the card sheet shows the hand cursor');

    await openChat.click();
    await p.waitForURL((u) => u.pathname === '/inbox' && u.searchParams.get('c') === riyaChat, { timeout: 15_000 });
    check('"Open chat" on the WhatsApp line opens that chat in the Inbox');
    await p.context().close();
  });

  it('custom board: drags the card Due soon → Reminded, then changes its value and notes', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards?board=${renewalsId}`);
    const card = boardCard(p, ARJUN);
    await card.waitFor({ timeout: 20_000 });
    await settle(p);
    await dragCard(p, card, boardColumn(p, ren.Reminded).locator('[data-card-stage-list]').first());
    await expect.poll(async () => (await sql.query(`SELECT stage_id FROM deals WHERE id = $1`, [arjunDeal])).rows[0].stage_id, { timeout: 15_000 }).toBe(ren.Reminded);
    await snap(p, 'owner', 'renewals-dragged', `${ARJUN} dragged into Reminded`);

    await boardCard(p, ARJUN).locator('button').first().click();
    const form = p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });
    await form.waitFor({ timeout: 15_000 });
    await expect(p.getByTestId('deal-tab-details').getAttribute('aria-selected')).resolves.toBe('true');
    await form.getByTestId('deal-value-input').fill('14999');
    await form.getByPlaceholder('Add notes...').fill(CARD_NOTES);
    await snap(p, 'owner', 'renewals-edit', 'Edit card: Details and Activity tabs; value 14999 and notes typed');
    await form.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => Number((await sql.query(`SELECT value FROM deals WHERE id = $1`, [arjunDeal])).rows[0].value), { timeout: 15_000 }).toBe(14999);
    check(`Owner dragged "${ARJUN}" from Due soon to Reminded and saved value 14999 and notes in its form`);
    await p.context().close();
  });

  it('custom board: the Activity tab shows the value change with ₹, the notes, the move and who added the card', async () => {
    const p = await newPage(people.owner);
    await openArjunActivity(p);
    const texts = await lineTexts(p);
    notes.push(`Coaching renewals card, owner, All: ${texts.join(' | ')}`);
    expect(texts).toEqual([
      `Asha Owner Owner changed the value from ${inr(11999)} to ${inr(14999)}`,
      "Asha Owner Owner changed the card's notes",
      'Asha Owner Owner moved the card from Due soon to Reminded',
      'Asha Owner Owner added the card',
    ]);
    expect(inr(14999)).toBe('₹14,999');
    await expect(lines(p).nth(1).innerText()).resolves.toContain(CARD_NOTES);
    // The form's Save button belongs to Details only.
    expect(await p.getByRole('button', { name: 'Save Changes' }).count()).toBe(0);
    await snap(p, 'owner', 'renewals-activity-all', `${ARJUN}, Activity, All: value ₹11,999 → ₹14,999, notes, stage move, added by hand`);
    await filterChip(p, 'edit').click();
    await expect.poll(() => lineKinds(p), { timeout: 10_000 }).toEqual(['edit']);
    await snap(p, 'owner', 'renewals-filter-edit', 'Filter Edits: only the value change');
    await filterChip(p, 'note').click();
    await expect.poll(() => lineKinds(p), { timeout: 10_000 }).toEqual(['note']);
    await filterChip(p, 'message').click();
    await activity(p).getByTestId('card-activity-empty').waitFor({ timeout: 10_000 });
    check(`Coaching renewals card, owner: Activity shows ${texts.join(' / ')} (₹ with Indian grouping from the account currency); the Save button is hidden on the Activity tab; Edits shows only the value change, Notes only the notes, Messages none (no chat on this card)`);
    await p.context().close();
  });
});

describe('other roles', () => {
  it('agent (light mode, laptop) sees the Opportunity card history, chat line included', async () => {
    const p = await newPage(people.agent, { scheme: 'light' });
    await openRiyaActivity(p);
    const texts = await lineTexts(p);
    expect(texts.length).toBe(4);
    expect(texts.some((t) => /^WhatsApp 5 messages, last reply from Asha Owner$/.test(t)), 'WhatsApp day line for the agent').toBe(true);
    expect(texts).toContain('Asha Owner Owner moved the card from New to Replied');
    await snap(p, 'agent', 'opportunity-activity-light', 'Agent, light mode: Riya Sharma (their chat) Activity, all four lines');
    check(`Agent (light mode) opens Riya Sharma (their assigned chat) and sees the same four lines: ${texts.join(' / ')}`);
    await p.context().close();
  });

  it('viewer (laptop, dark) sees the custom board card history; nothing to edit', async () => {
    const p = await newPage(people.viewer);
    await openArjunActivity(p);
    const texts = await lineTexts(p);
    expect(texts[0]).toBe(`Asha Owner Owner changed the value from ${inr(11999)} to ${inr(14999)}`);
    expect(texts.length).toBe(4);
    expect(await p.getByRole('button', { name: 'Save Changes' }).count()).toBe(0);
    await snap(p, 'viewer', 'renewals-activity', `Viewer: ${ARJUN} Activity, same four lines`);
    check(`Viewer opens "${ARJUN}" and sees its four lines (value with ₹ first); no Save button`);
    await p.context().close();
  });

  it('viewer on a phone (dark): tabs and chips are 44px, the timeline fits, filters work', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await openRiyaActivity(p);
    await snap(p, 'viewer', 'phone-activity-all', 'Phone, viewer: Riya Sharma Activity, All');
    const small = await smallTargets(p, '[data-testid="card-activity"], [data-testid="enquiry-detail"] [role="tablist"]');
    notes.push(`Phone (390px), viewer, under 44x44 in the Activity tab, its tabs and chips: ${small.join(', ') || 'none'}`);
    expect(small, 'tap targets under 44px').toEqual([]);
    const wide = await activity(p).evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide, 'the timeline does not scroll sideways').toBeLessThanOrEqual(1);
    await expectChipFade(p, 'viewer', 'dark', 'Opportunity sheet');
    await filterChip(p, 'message').click();
    await expect.poll(() => lineKinds(p), { timeout: 10_000 }).toEqual(['message']);
    await snap(p, 'viewer', 'phone-filter-messages', 'Phone, viewer: Messages filter, one WhatsApp line with Open chat');
    check(`Phone (390px), viewer: Activity tab opens on Riya Sharma; every tab, chip and link there is at least 44x44; nothing scrolls sideways; the Messages chip narrows it to the WhatsApp line`);
    await p.context().close();
  });

  it('owner on a phone (light): the custom board card history', async () => {
    const p = await newPage(people.owner, { phone: true, scheme: 'light' });
    await openArjunActivity(p);
    const texts = await lineTexts(p);
    expect(texts.length).toBe(4);
    const small = await smallTargets(p, '[data-testid="card-activity"], [role="dialog"] [role="tablist"]');
    notes.push(`Phone (390px), owner light, deal form Activity: under 44x44: ${small.join(', ') || 'none'}`);
    expect(small, 'tap targets under 44px').toEqual([]);
    await snap(p, 'owner', 'phone-renewals-light', `Phone, light mode: ${ARJUN} Activity`);
    await expectChipFade(p, 'owner', 'light', 'card form');
    check('Phone (390px), owner in light mode: the custom board card shows its four lines; tabs and chips at least 44x44');
    await p.context().close();
  });
});

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    check(`Uncaught page errors in the run: ${pageErrors.length}`);
    expect(pageErrors).toEqual([]);
  });
});
