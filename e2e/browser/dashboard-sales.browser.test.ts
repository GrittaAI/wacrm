// The Dashboard's Sales row, end to end in a real Chromium on the
// production build (fresh Postgres, local AWS fakes).
//
// One account (money in rupees) with an owner, an agent and a viewer,
// enquiries on the board, cards in "Call booked", and a second pipeline
// with open, won and lost deals. Checks that the row sits right under
// the messaging tiles, that every number follows Today / 7 / 30 days,
// that an agent sees only their own numbers, that it shimmers while
// loading, and that on a phone every tile is big enough to tap. Every
// step saves a screenshot to e2e-screenshots/dashboard-sales/.
//
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/dashboard-sales.browser.test.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { screenshotWholePage, sidewaysOverflow } from './app-frame';

import { createCoach, pgClient, type Coach } from '../session';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/dashboard-sales');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = { owner: 'Asha Owner', agent: 'Ravi Agent', viewer: 'Vik Viewer' };

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
const shots: string[] = [];
const checks: string[] = [];
const pageErrors: string[] = [];
let shot = 0;
const app = () => inject('e2e').app;

function writeReport() {
  writeFileSync(
    path.join(OUT, 'report.md'),
    [
      '# Dashboard Sales row: browser test',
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

async function snap(p: Page, who: Role, name: string, note: string, fullPage = false) {
  shot += 1;
  const file = `${String(shot).padStart(2, '0')}-${who}-${name}.png`;
  await p.waitForLoadState('networkidle').catch(() => {});
  // The frame is pinned and only <main> scrolls, so a plain fullPage shot
  // would show one screen: let the frame grow to the whole page for it.
  if (fullPage) await screenshotWholePage(p, { path: path.join(OUT, file) });
  else await p.screenshot({ path: path.join(OUT, file), animations: 'disabled' });
  shots.push(`| ${shot} | ${file} | ${p.url().replace(app(), '')} | ${NAMES[who]} (${who}): ${note} |`);
  writeReport();
}

async function newPage(who: Coach, viewport = DESKTOP, colorScheme: 'dark' | 'light' = 'dark'): Promise<Page> {
  const ctx = await browser.newContext({ viewport, colorScheme, timezoneId: 'Asia/Kolkata', isMobile: viewport === PHONE, hasTouch: viewport === PHONE });
  ctx.on('page', (p) => p.on('pageerror', (e) => pageErrors.push(`${who.name} ${p.url()}: ${e.message}`)));
  await ctx.addCookies(
    who.cookie.split('; ').map((pair) => {
      const i = pair.indexOf('=');
      return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' as const };
    }),
  );
  return ctx.newPage();
}

const row = (p: Page) => p.getByTestId('sales-row');
const tile = (p: Page, id: string) => p.getByTestId(`sales-${id}`);

/** Main number on each tile, in order: leads, closed, pipeline value, open deals, calls. */
async function numbers(p: Page) {
  await row(p).waitFor({ timeout: 20_000 });
  const out: Record<string, string> = {};
  for (const id of ['leads', 'closed', 'pipeline-value', 'open-deals', 'calls']) {
    out[id] = (await tile(p, id).locator('span.text-2xl').innerText()).trim();
  }
  return out;
}

async function expectNumbers(p: Page, want: Record<string, string>) {
  await expect.poll(() => numbers(p), { timeout: 20_000 }).toEqual(want);
}

async function pickRange(p: Page, label: string, days: number) {
  await p.getByRole('tab', { name: label, exact: true }).click();
  await p.waitForURL(new RegExp(`range=${days}`));
  await expect.poll(() => row(p).locator('h2 + span').innerText(), { timeout: 15_000 }).toMatch(label === 'Today' ? /Today/ : new RegExp(`${days} days`));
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

  const contact = async (name: string, phone: string, assignee: string | null = null) => {
    const c = await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [owner, acct, phone, name]);
    const conv = await sql.query(
      `INSERT INTO conversations (user_id, account_id, contact_id, assigned_agent_id, last_message_at) VALUES ($1,$2,$3,$4, now()) RETURNING id`,
      [owner, acct, c.rows[0].id, assignee],
    );
    await sql.query(`INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES ($1,'customer','text',$2,'delivered')`, [conv.rows[0].id, `Hi, I am ${name}`]);
    return c.rows[0].id as string;
  };
  const riya = await contact('Riya Sharma', '+919811300001', people.agent.id);
  const karan = await contact('Karan Mehta', '+919811300002');
  const neha = await contact('Neha Rao', '+919811300003');
  const arjun = await contact('Arjun Nair', '+919811300004');
  const meera = await contact('Meera Iyer', '+919811300005');

  const enq = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  const stage = async (pipeline: string, key: string) =>
    (await sql.query(`SELECT id FROM pipeline_stages WHERE pipeline_id=$1 AND stage_key=$2`, [pipeline, key])).rows[0].id as string;
  const sNew = await stage(enq, 'new');
  const sCall = await stage(enq, 'call_booked');
  const sWon = await stage(enq, 'won');

  const deal = async (o: { contact: string; pipeline: string; stage: string; title: string; value?: number; status?: string; daysAgo?: number; closedDaysAgo?: number }) => {
    const r = await sql.query(
      `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title, value, status, created_at, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() - make_interval(days => $9), CASE WHEN $10::int IS NULL THEN NULL ELSE now() - make_interval(days => $10::int) END)
       RETURNING id`,
      [owner, acct, o.contact, o.pipeline, o.stage, o.title, o.value ?? 0, o.status ?? 'open', o.daysAgo ?? 0, o.closedDaysAgo ?? null],
    );
    return r.rows[0].id as string;
  };
  // Enquiries: two today, one 3 days ago, one 12 days ago, and one made
  // a client 10 days ago.
  await deal({ contact: riya, pipeline: enq, stage: sNew, title: 'Riya Sharma' });
  const k = await deal({ contact: karan, pipeline: enq, stage: sNew, title: 'Karan Mehta' });
  const n = await deal({ contact: neha, pipeline: enq, stage: sNew, title: 'Neha Rao', daysAgo: 3 });
  await deal({ contact: arjun, pipeline: enq, stage: sNew, title: 'Arjun Nair', daysAgo: 12 });
  await deal({ contact: meera, pipeline: enq, stage: sWon, title: 'Meera Iyer', status: 'won', daysAgo: 12, closedDaysAgo: 10 });
  // Karan and Neha book a call (moving the card stamps the booking).
  await sql.query(`UPDATE deals SET stage_id=$1 WHERE id = ANY($2)`, [sCall, [k, n]]);

  // A second pipeline with money in it.
  const pkg = (await sql.query(`INSERT INTO pipelines (user_id, account_id, name) VALUES ($1,$2,'Coaching packages') RETURNING id`, [owner, acct])).rows[0].id as string;
  const pStage = (await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,'Proposal sent',0) RETURNING id`, [pkg])).rows[0].id as string;
  await deal({ contact: karan, pipeline: pkg, stage: pStage, title: '12-week plan', value: 11999 });
  await deal({ contact: arjun, pipeline: pkg, stage: pStage, title: '6-month plan', value: 24999, daysAgo: 20 });
  await deal({ contact: neha, pipeline: pkg, stage: pStage, title: '12-week plan', value: 11999, status: 'won', closedDaysAgo: 0 });
  await deal({ contact: meera, pipeline: pkg, stage: pStage, title: '16-week plan', value: 14999, status: 'won', daysAgo: 8, closedDaysAgo: 5 });
  await deal({ contact: arjun, pipeline: pkg, stage: pStage, title: 'Trial month', value: 9999, status: 'lost', daysAgo: 2, closedDaysAgo: 1 });

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('owner on a laptop', () => {
  it('shimmers while the numbers load, with no loading text', async () => {
    const p = await newPage(people.owner);
    // Hold the dashboard's data call so the loading state stays on screen.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await p.route('**/api/data**', async (route) => {
      const body = route.request().postData() ?? '';
      if (body.includes('dashboard_overview')) await held;
      await route.continue();
    });
    await p.goto(`${app()}/dashboard?range=1`);
    const busy = p.locator('section[aria-busy="true"]').filter({ has: p.getByRole('heading', { name: 'Sales', exact: true }) });
    await busy.waitFor({ timeout: 15_000 });
    expect(await busy.locator('[data-slot="skeleton"], .animate-pulse, [class*="shimmer"]').count()).toBeGreaterThanOrEqual(5);
    const text = await p.locator('main').innerText();
    expect(text).not.toMatch(/loading|waking up/i);
    await snap(p, 'owner', 'loading', 'Sales row shimmers in the shape of its five tiles while the numbers load');
    check('While loading, the Sales row shows five shimmer tiles and no loading text');
    release();
    await row(p).waitFor({ timeout: 20_000 });
    await p.context().close();
  });

  it('shows the Sales row right under the messaging tiles, for today', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=1`);
    await row(p).waitFor({ timeout: 20_000 });
    await expectNumbers(p, { leads: '2', closed: '1', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await expect(tile(p, 'closed').innerText()).resolves.toContain('₹11,999 won');
    await expect(tile(p, 'pipeline-value').innerText()).resolves.toContain('+₹11,999 added');
    await expect(tile(p, 'open-deals').innerText()).resolves.toContain('3 new');

    // Placement: below "Waiting for a reply" / "Unassigned", above the KPI tiles.
    const waiting = await p.locator('a[href="/inbox?filter=waiting"]').first().boundingBox();
    const sales = await row(p).boundingBox();
    const kpi = await p.getByText('New conversations', { exact: true }).first().boundingBox();
    expect(waiting && sales && kpi).toBeTruthy();
    expect(sales!.y).toBeGreaterThan(waiting!.y + waiting!.height - 1);
    expect(kpi!.y).toBeGreaterThan(sales!.y + sales!.height - 1);
    // All five tiles in one row on a laptop.
    const tops = await Promise.all(['leads', 'closed', 'pipeline-value', 'open-deals', 'calls'].map(async (id) => (await tile(p, id).boundingBox())!.y));
    expect(new Set(tops.map((y) => Math.round(y))).size).toBe(1);
    // Hand cursor on every tile.
    for (const id of ['leads', 'closed', 'pipeline-value', 'open-deals', 'calls']) {
      await expect(tile(p, id).evaluate((el) => getComputedStyle(el).cursor)).resolves.toBe('pointer');
    }
    await snap(p, 'owner', 'today', 'Today: 2 leads, 1 closed deal (₹11,999), ₹36,998 pipeline, 6 open deals, 2 calls booked');
    check('Owner, Today: leads 2, closed 1 (₹11,999 won), pipeline ₹36,998 (+₹11,999 added), open deals 6 (3 new), calls 2');
    check('The row sits under the messaging tiles and above the KPI tiles; five tiles in one row on a laptop; hand cursor on each');
    await p.context().close();
  });

  it('follows the time frame: 7 days, then 30 days', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=1`);
    await row(p).waitFor({ timeout: 20_000 });

    await pickRange(p, '7 days', 7);
    await expectNumbers(p, { leads: '3', closed: '2', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await expect(tile(p, 'closed').innerText()).resolves.toContain('₹26,998 won');
    await expect(tile(p, 'open-deals').innerText()).resolves.toContain('4 new');
    await snap(p, 'owner', '7-days', '7 days: 3 leads, 2 closed (₹26,998), pipeline ₹36,998, 6 open, 2 calls');
    check('Owner, 7 days: leads 3, closed 2 (₹26,998 won), open deals 6 (4 new), calls 2');

    await pickRange(p, '30 days', 30);
    await expectNumbers(p, { leads: '5', closed: '3', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await expect(tile(p, 'pipeline-value').innerText()).resolves.toContain('+₹36,998 added');
    await expect(tile(p, 'open-deals').innerText()).resolves.toContain('6 new');
    await snap(p, 'owner', '30-days', '30 days: 5 leads, 3 closed, pipeline ₹36,998 (all added this month), 6 open, 2 calls');
    check('Owner, 30 days: leads 5, closed 3, pipeline ₹36,998 (+₹36,998 added), open deals 6 (6 new), calls 2');
    await p.context().close();
  });

  it('opens Boards from the Leads and Open deals tiles', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/dashboard?range=7`);
    await row(p).waitFor({ timeout: 20_000 });
    await tile(p, 'leads').click();
    await p.waitForURL((u) => u.pathname === '/boards');
    await p.getByTestId('opportunity-board').getByText('Riya Sharma').first().waitFor({ timeout: 20_000 });
    await expect(p.getByTestId('board-tab-opportunity').getAttribute('aria-selected')).resolves.toBe('true');
    await snap(p, 'owner', 'leads-opens-enquiries', 'Tapping Leads opens Boards on the Opportunity tab');
    await p.goBack();
    await row(p).waitFor({ timeout: 20_000 });
    await tile(p, 'open-deals').click();
    await p.waitForURL((u) => u.pathname === '/boards');
    // Every board is a tab there, the deals' own board included.
    await p.getByTestId('board-tabs').getByRole('tab', { name: /Coaching packages/ }).waitFor({ timeout: 20_000 });
    check('Tapping Leads opens Boards on the Opportunity tab (Riya shown), and tapping Open deals opens Boards with the Coaching packages tab');
    await p.context().close();
  });

  it('looks right in light mode', async () => {
    const p = await newPage(people.owner, DESKTOP, 'light');
    await p.goto(`${app()}/dashboard?range=7`);
    await expectNumbers(p, { leads: '3', closed: '2', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await snap(p, 'owner', 'light', 'Sales row in light mode, 7 days');
    await p.context().close();
  });
});

describe('agent and viewer', () => {
  it('the agent sees only their own numbers', async () => {
    const p = await newPage(people.agent);
    await p.goto(`${app()}/dashboard?range=7`);
    // Riya's chat is the agent's, so Riya's enquiry is theirs.
    await expectNumbers(p, { leads: '1', closed: '0', 'pipeline-value': '₹0', 'open-deals': '1', calls: '0' });
    await snap(p, 'agent', '7-days', 'Agent, 7 days: only Riya (their chat): 1 lead, 1 open deal');
    check('Agent, 7 days: leads 1, closed 0, pipeline ₹0, open deals 1, calls 0 (only the enquiry from their own chat)');
    await p.context().close();
  });

  it('the viewer sees the whole account', async () => {
    const p = await newPage(people.viewer);
    await p.goto(`${app()}/dashboard?range=7`);
    await expectNumbers(p, { leads: '3', closed: '2', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await snap(p, 'viewer', '7-days', 'Viewer, 7 days: same numbers as the owner');
    check('Viewer, 7 days: same numbers as the owner');
    await p.context().close();
  });
});

describe('on a phone', () => {
  it('two tiles a row, the last across both, and everything big enough to tap', async () => {
    const p = await newPage(people.owner, PHONE);
    await p.goto(`${app()}/dashboard?range=7`);
    await expectNumbers(p, { leads: '3', closed: '2', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await row(p).scrollIntoViewIfNeeded();
    const box = async (id: string) => (await tile(p, id).boundingBox())!;
    const [leads, closed, value, open, calls] = await Promise.all(['leads', 'closed', 'pipeline-value', 'open-deals', 'calls'].map(box));
    expect(Math.round(leads.y)).toBe(Math.round(closed.y));
    expect(Math.round(value.y)).toBe(Math.round(open.y));
    expect(calls.y).toBeGreaterThan(open.y);
    expect(calls.width).toBeGreaterThan(leads.width * 1.8);
    // Nothing in the row is under 44x44, and nothing spills off the screen.
    const small = await row(p).locator('a, button, [role="button"]').evaluateAll(
      (els, min) =>
        els
          .map((el) => ({ r: el.getBoundingClientRect(), t: (el.textContent ?? '').trim().slice(0, 30) }))
          .filter(({ r }) => r.width < (min as number) || r.height < (min as number))
          .map(({ r, t }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
      TAP_MIN,
    );
    expect(small).toEqual([]);
    // The won total on the Closed deals tile reads in full on a phone.
    const wonCut = await tile(p, 'closed').getByText('₹26,998 won').evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(wonCut, 'won total cut short on a phone').toBe(false);
    // Only <main> scrolls (the frame is pinned), so that's where a page
    // too wide for the phone would show; the document is checked too.
    const overflow = await sidewaysOverflow(p);
    expect(overflow.main, 'Dashboard scrolls sideways inside <main> on a phone').toBeLessThanOrEqual(0);
    expect(overflow.document, 'page scrolls sideways on a phone').toBeLessThanOrEqual(0);
    for (const id of ['leads', 'closed', 'pipeline-value', 'open-deals', 'calls']) {
      const truncated = await tile(p, id).locator('span.text-2xl').evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(truncated, `${id} number cut short on a phone`).toBe(false);
    }
    await snap(p, 'owner', 'phone', 'Phone: two tiles a row, Calls booked across the bottom; every tile at least 44x44');
    await snap(p, 'owner', 'phone-full', 'Phone: the whole Dashboard', true);
    check('Phone (390x844): two tiles a row, Calls booked spans both, no numbers cut short, nothing to tap under 44x44, no sideways scroll');
    await p.context().close();
  });

  it('a viewer on a phone in light mode', async () => {
    const p = await newPage(people.viewer, PHONE, 'light');
    await p.goto(`${app()}/dashboard?range=1`);
    await expectNumbers(p, { leads: '2', closed: '1', 'pipeline-value': '₹36,998', 'open-deals': '6', calls: '2' });
    await row(p).scrollIntoViewIfNeeded();
    await snap(p, 'viewer', 'phone-light', 'Viewer on a phone, light mode, Today');
    await p.context().close();
  });

  it('had no page errors', () => {
    expect(pageErrors).toEqual([]);
    check('No uncaught page errors in any of the runs above');
  });
});
