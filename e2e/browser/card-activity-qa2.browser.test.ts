// Card activity (part 4), round 2: the tester's recheck. Real Chromium on
// the production build (fresh Postgres, local AWS fakes). Written apart
// from card-activity.browser.test.ts (the coder's) and
// card-activity-qa.browser.test.ts (round 1's tester file).
//
// What round 2 changed, checked here:
//   T1  filter chips wrap on a laptop (Messages on a second row in the
//       Opportunity sheet); phones keep one sideways row of 44px chips
//   T2  lost reason: set / changed old -> new / cleared / custom text
//   T3  won / lost / reopen are one line with the stage they left; same
//       instant, same person, different fields fold into one entry.
//       Tried to break: value + title in one save; stage then title in
//       two quick saves; two people in one transaction (no fold); won and
//       a stage move in two back-to-back transactions (no fold); the same
//       field twice in one transaction; 60 same-timestamp rows (20 won /
//       reopen cycles) whose fold pair is split by the page boundary
//   T4  the WhatsApp day line shows its time once
//   R7  contact linked / changed / unlinked, "another contact" for an
//       agent who can't see it
//   R6  a Flow (webhook -> keyword flow -> set_tag) reads
//       "Automation: <flow name>"
//   R2  an agent's card linked (deal_id) to a coaching client of a hidden
//       contact: no entry, and no goal / weight anywhere in the response
//       body; a client the agent coaches shows, still without goal / weight
//   Sweep: owner / admin / agent / viewer, dark / light, laptop / phone,
//       shimmer (no loading text), hand cursor, 44px phone taps, no
//       polling over 20 s, no page errors
//
// Screenshots: e2e-screenshots/card-activity-qa2/ with report.md.
// Run: npx vitest run -c vitest.browser.config.ts e2e/browser/card-activity-qa2.browser.test.ts
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { chromium, type Browser, type Page, type Request } from 'playwright';

import { createCoach, pgClient, type Coach } from '../session';
import { encrypt } from '@/lib/whatsapp/encryption';

const OUT = path.resolve(__dirname, '../../e2e-screenshots/card-activity-qa2');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TAP_MIN = 44;

type Role = 'owner' | 'admin' | 'agent' | 'viewer';
const NAMES: Record<Role, string> = { owner: 'Asha Owner', admin: 'Adi Admin', agent: 'Ravi Agent', viewer: 'Vik Viewer' };
const A = 'Asha Owner Owner';
const AD = 'Adi Admin Admin';
const AG = 'Ravi Agent Agent';
const RENEWALS = ['Due soon', 'Reminded', 'Renewed', 'Not renewing'];
const NEEL = 'Neel Kapoor';
const SAVE = 'Save test card';
const FOLD = 'Fold test card';
const LOST = 'Lost reason card';
const BULK = 'Won reopen bulk card';
const LINK = 'Link test card';
const SECRET = 'Secret client card';
const COACHED = 'Coached by agent card';
const IRA2 = 'Ira Two';
const HARSH = 'Harsh Hidden';
const FLOW = 'Welcome flow';
const FLOW_TAG = 'Flow lead';
const FARAH = 'Farah Flow';
const FARAH_PHONE = '919811700099';
const PNID = `e2e-pnid-qa2-${randomUUID().slice(0, 8)}`;
const SECRET_GOAL = 'SECRETGOAL lose nine kilos';
const SECRET_PKG = 'Secret Package';
const AGENT_PKG = 'Agent Coached Package';
const CYCLES = 20;

const people = {} as Record<Role, Coach>;
const sql = pgClient();
let browser: Browser;
let opportunityId = '';
let renewalsId = '';
let opp: Record<string, string> = {};
let ren: Record<string, string> = {};
const deal: Record<string, string> = {};
let ira2 = '';
let harsh = '';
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
      '# Card activity (part 4), round 2: tester QA2 browser test',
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

const isActivityCall = (r: Request) => r.url().includes('/api/data') && (r.postData() ?? '').includes('card_activity');
const isOlderCall = (r: Request) => isActivityCall(r) && !/p_before_at\\?"\s*:\s*null/.test(r.postData() ?? '');

const activity = (p: Page) => p.getByTestId('card-activity');
const lines = (p: Page) => activity(p).getByTestId('card-activity-line');
const lineTexts = (p: Page) =>
  lines(p).evaluateAll((els) => els.map((e) => (e.querySelector('p')?.textContent ?? '').replace(/\s+/g, ' ').trim()));
const lineTimes = (p: Page) => lines(p).evaluateAll((els) => els.map((e) => e.querySelector('time')?.getAttribute('datetime') ?? ''));
const filterChip = (p: Page, f: string) => p.getByTestId(`card-activity-filter-${f}`);
const boardCard = (p: Page, title: string) => p.getByTestId('pipeline-board').locator('[data-card-id]', { hasText: title }).first();
const dealForm = (p: Page) => p.getByRole('dialog').filter({ has: p.getByTestId('deal-value-input') });

async function stageIds(pipelineId: string): Promise<Record<string, string>> {
  const r = await sql.query(`SELECT id, coalesce(stage_key, name) AS k FROM pipeline_stages WHERE pipeline_id = $1`, [pipelineId]);
  return Object.fromEntries(r.rows.map((row) => [row.k as string, row.id as string]));
}

async function dealRow(id: string) {
  return (await sql.query(`SELECT stage_id, status, title, value, contact_id, lost_reason FROM deals WHERE id = $1`, [id])).rows[0];
}

/** One transaction signed in as `userId` (auth.uid()), as the app's own writes are. `fn` may switch the user mid-way with `as`. */
async function asUser(userId: string, fn: (as: (id: string) => Promise<void>) => Promise<void>) {
  const as = async (id: string) => {
    await sql.query(`SELECT set_config('app.user_id', $1, true)`, [id]);
  };
  await sql.query('BEGIN');
  try {
    await as(userId);
    await fn(as);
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

/** Where each filter chip sits, relative to the chip row. */
async function chipBoxes(p: Page) {
  return activity(p)
    .locator('[role="group"]')
    .first()
    .evaluate((g) => {
      const box = g.getBoundingClientRect();
      const style = getComputedStyle(g);
      const chips = Array.from(g.querySelectorAll('button')).map((b) => {
        const r = b.getBoundingClientRect();
        return { text: (b.textContent ?? '').trim(), top: Math.round(r.top - box.top), left: Math.round(r.left - box.left), right: Math.round(r.right - box.left), h: Math.round(r.height), w: Math.round(r.width) };
      });
      return {
        width: Math.round(box.width),
        scrollWidth: g.scrollWidth,
        clientWidth: g.clientWidth,
        overflowX: style.overflowX,
        wrap: style.flexWrap,
        mask: (style as unknown as Record<string, string>).maskImage || (style as unknown as Record<string, string>).webkitMaskImage || 'none',
        chips,
      };
    });
}

async function openOpportunityActivity(p: Page, name: string) {
  await p.goto(`${app()}/boards`);
  await p.getByRole('button', { name: `Open ${name}`, exact: true }).click({ timeout: 20_000 });
  await p.getByTestId('enquiry-detail').waitFor({ timeout: 15_000 });
  await p.getByTestId('enquiry-tab-activity').click();
  await lines(p).first().waitFor({ timeout: 15_000 });
}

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

async function whatsappMessage(text: string, from: string, name: string) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'e2e-waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
      contacts: [{ profile: { name }, wa_id: from }],
      messages: [{ from, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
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

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await sql.connect();
  people.owner = await createCoach(NAMES.owner);
  for (const r of ['admin', 'agent', 'viewer'] as const) {
    people[r] = await createCoach(NAMES[r]);
    await sql.query(`UPDATE profiles SET account_id=$1, account_role=$2 WHERE user_id=$3`, [people.owner.accountId, r, people[r].id]);
    await sql.query(`DELETE FROM accounts WHERE owner_user_id = $1`, [people[r].id]);
    people[r].accountId = people.owner.accountId;
  }
  const acct = people.owner.accountId;
  const owner = people.owner.id;
  const agent = people.agent.id;
  await sql.query(`UPDATE accounts SET default_currency = 'INR' WHERE id = $1`, [acct]);
  opportunityId = (await sql.query(`SELECT ensure_enquiries_pipeline($1) AS id`, [acct])).rows[0].id as string;
  opp = await stageIds(opportunityId);

  const contact = async (name: string, phone: string, userId = owner) =>
    (await sql.query(`INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1,$2,$3,$4) RETURNING id`, [userId, acct, phone, name])).rows[0].id as string;

  // Neel: a WhatsApp enquiry; messages yesterday and today (two day lines).
  const neel = await contact(NEEL, '+919811700001');
  const neelChat = (await sql.query(`INSERT INTO conversations (user_id, account_id, contact_id, last_message_at) VALUES ($1,$2,$3, now()) RETURNING id`, [owner, acct, neel])).rows[0].id as string;
  deal.neel = (await sql.query(`SELECT open_enquiry_for_contact($1,$2,$3) AS id`, [acct, neel, neelChat])).rows[0].id as string;
  // Yesterday's two messages (before the card), then today's three (after it).
  const msg = async (who: 'customer' | 'agent', text: string, at: string, args: unknown[] = []) =>
    sql.query(
      `INSERT INTO messages (conversation_id, sender_type, sender_id, sender_name, content_type, content_text, status, created_at)
       VALUES ($1,$2,$3,$4,'text',$5,'delivered', ${at})`,
      [neelChat, who, who === 'agent' ? owner : null, who === 'agent' ? NAMES.owner : null, text, ...args],
    );
  await msg('customer', 'Hi, is the evening batch open?', `now() - interval '1 day 2 minutes'`);
  await msg('agent', 'Yes, 7 PM on weekdays.', `now() - interval '1 day 1 minute'`);
  await msg('customer', 'What does it cost?', 'clock_timestamp()');
  await msg('agent', 'Plans start at 8k a month.', 'clock_timestamp()');
  await msg('customer', 'Thanks, will think.', 'clock_timestamp()');

  renewalsId = (await sql.query(`INSERT INTO pipelines (user_id, account_id, name, created_at) VALUES ($1,$2,'Coaching renewals', now() + interval '1 second') RETURNING id`, [owner, acct])).rows[0].id as string;
  for (const [i, name] of RENEWALS.entries()) {
    await sql.query(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1,$2,$3)`, [renewalsId, name, i]);
  }
  ren = await stageIds(renewalsId);
  const addDeal = async (userId: string, contactId: string | null, title: string, value: number) => {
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
  deal.save = await addDeal(owner, await contact('Om Save', '+919811700002'), SAVE, 5000);
  deal.fold = await addDeal(owner, await contact('Fay Fold', '+919811700003'), FOLD, 100);
  deal.lost = await addDeal(owner, await contact('Lata Lost', '+919811700004'), LOST, 2500);
  deal.bulk = await addDeal(owner, await contact('Bina Bulk', '+919811700005'), BULK, 3000);
  // The agent's own cards and contacts (visible to them); the owner's hidden ones.
  ira2 = await contact(IRA2, '+919811700006', agent);
  harsh = await contact(HARSH, '+919811700007');
  const hema = await contact('Hema Hidden', '+919811700008');
  const hari = await contact('Hari Hidden', '+919811700009');
  deal.link = await addDeal(agent, ira2, LINK, 4000);
  deal.secret = await addDeal(agent, await contact('Ira Three', '+919811700010', agent), SECRET, 6000);
  deal.coached = await addDeal(agent, await contact('Ira Four', '+919811700011', agent), COACHED, 7000);

  // Coaching clients linked to the agent's cards by deal_id, of contacts
  // the agent can't see: one coached by the owner (hidden from the
  // agent), one coached by the agent (theirs to see). Goal and weights set.
  const client = async (contactId: string, dealId: string, coach: string, pkg: string) => {
    let id = '';
    await asUser(owner, async () => {
      id = (
        await sql.query(
          `INSERT INTO coaching_clients (account_id, contact_id, status, package_name, start_date, length_weeks, end_date,
             coach_user_id, goal, start_weight_kg, goal_weight_kg, deal_id, created_by_user_id)
           VALUES ($1,$2,'active',$3, current_date, 12, current_date + 84, $4, $5, 93.7, 71.3, $6, $7) RETURNING id`,
          [acct, contactId, pkg, coach, SECRET_GOAL, dealId, owner],
        )
      ).rows[0].id as string;
    });
    // A later edit: the goal and a weight change, and the status.
    await asUser(owner, async () => {
      await sql.query(`UPDATE coaching_clients SET goal = $2, goal_weight_kg = 69.9, status = 'paused' WHERE id = $1`, [id, `${SECRET_GOAL} by June`]);
    });
    return id;
  };
  await client(hema, deal.secret, owner, SECRET_PKG);
  await client(hari, deal.coached, agent, AGENT_PKG);

  // A flow the WhatsApp webhook starts on the keyword "flowtest": tag the contact.
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [owner, acct, PNID, encrypt('e2e-token-meta-will-refuse')],
  );
  const flowTag = (await sql.query(`INSERT INTO tags (user_id, account_id, name, color) VALUES ($1,$2,$3,'#22c55e') RETURNING id`, [owner, acct, FLOW_TAG])).rows[0].id as string;
  const flow = (
    await sql.query(
      `INSERT INTO flows (user_id, account_id, name, status, trigger_type, trigger_config, entry_node_id)
       VALUES ($1,$2,$3,'active','keyword',$4::jsonb,'start') RETURNING id`,
      [owner, acct, FLOW, JSON.stringify({ keywords: ['flowtest'], match_type: 'contains' })],
    )
  ).rows[0].id as string;
  for (const [key, type, config] of [
    ['start', 'start', { next_node_key: 'tag1' }],
    ['tag1', 'set_tag', { mode: 'add', tag_id: flowTag, next_node_key: 'end' }],
    ['end', 'end', {}],
  ] as const) {
    await sql.query(`INSERT INTO flow_nodes (flow_id, node_key, node_type, config) VALUES ($1,$2,$3,$4::jsonb)`, [flow, key, type, JSON.stringify(config)]);
  }

  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  writeReport();
  await browser?.close();
  await sql.end();
});

describe('T3: won, lost and reopened on the Opportunity board (one line each, with the stage they left)', () => {
  it('owner moves Neel to Replied, marks him lost (Stopped replying), moves him to Payment pending; then a move to Won', async () => {
    const p = await newPage(people.owner);
    await p.goto(`${app()}/boards`);
    const menu = async () => {
      await settle(p);
      await p.getByRole('button', { name: `Actions for ${NEEL}` }).click({ timeout: 20_000 });
    };
    await menu();
    await p.getByRole('menuitem', { name: 'Move to' }).click();
    await p.getByRole('menuitem', { name: 'Replied', exact: true }).click();
    await expect.poll(async () => (await dealRow(deal.neel)).stage_id, { timeout: 15_000 }).toBe(opp.replied);

    await menu();
    await p.getByRole('menuitem', { name: 'Mark as lost' }).click();
    const dlg = p.getByRole('dialog');
    await dlg.getByRole('radio', { name: 'Stopped replying' }).click();
    await dlg.getByRole('button', { name: 'Mark as lost' }).click();
    await expect.poll(async () => (await dealRow(deal.neel)).status, { timeout: 15_000 }).toBe('lost');
    expect((await dealRow(deal.neel)).lost_reason).toBe('no_reply');

    await menu();
    await p.getByRole('menuitem', { name: 'Move to' }).click();
    await p.getByRole('menuitem', { name: 'Payment pending', exact: true }).click();
    await expect.poll(async () => (await dealRow(deal.neel)).stage_id, { timeout: 15_000 }).toBe(opp.payment_pending);
    expect((await dealRow(deal.neel)).status).toBe('open');
    await p.context().close();

    // The screen sends a move to Won through Make client for a card with a
    // contact; the move itself is move_deal (the same call a drag makes).
    const won = await people.owner.db.rpc('move_deal', { p_deal_id: deal.neel, p_stage_id: opp.won });
    expect(won.error).toBeNull();
    expect((await dealRow(deal.neel)).status).toBe('won');
    check(`Owner, Opportunity board (menu): ${NEEL} New → Replied; Mark as lost "Stopped replying" (status lost, reason no_reply); Move to → Payment pending (status open); then move_deal to Won (status won)`);
  });

  it('Neel\'s Activity: one line per won / lost / reopen, with the stage; the WhatsApp day lines show the time once (T4)', async () => {
    const p = await newPage(people.owner);
    await openOpportunityActivity(p, NEEL);
    const texts = await lineTexts(p);
    notes.push(`${NEEL}, owner, All: ${texts.join(' | ')}`);
    const want = [
      `${A} marked the card won (from Payment pending)`,
      `${A} reopened the card and moved it from Lost to Payment pending`,
      `${A} marked the card lost: Stopped replying (from Replied)`,
      `${A} moved the card from New to Replied`,
      'WhatsApp 3 messages, last reply from Asha Owner',
      'System created the card from a WhatsApp message',
      'WhatsApp 2 messages, last reply from Asha Owner',
    ];
    expect(texts).toEqual(want);
    // No stray stage lines next to won / lost / reopened.
    expect(texts.filter((t) => /moved the card from (Payment pending to Won|Replied to Lost|Lost to Payment pending)/.test(t))).toEqual([]);

    // T4: each WhatsApp day line shows one time (in the <time> under it), none in its words.
    const chat = await activity(p)
      .locator('[data-testid="card-activity-line"][data-message="chatDay"]')
      .evaluateAll((els) =>
        els.map((e) => ({
          all: ((e as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim(),
          words: (e.querySelector('p')?.textContent ?? '').trim(),
          time: e.querySelector('time')?.textContent ?? '',
        })),
      );
    notes.push(`WhatsApp day lines: ${JSON.stringify(chat)}`);
    expect(chat.length).toBe(2);
    for (const c of chat) {
      expect(c.all.match(/\d{1,2}:\d{2}/g) ?? [], `one time in "${c.all}"`).toHaveLength(1);
      expect(c.words).not.toMatch(/\d{1,2}:\d{2}/);
      expect(c.time).toMatch(/^\d{1,2}:\d{2}\s?(AM|PM|am|pm)?$/);
    }
    await snap(p, 'owner', 'neel-activity', `${NEEL}: won (from Payment pending), reopened Lost → Payment pending, lost: Stopped replying (from Replied), moved; two WhatsApp day lines, one time each`);
    await activity(p).locator('[data-message="chatDay"]').first().scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'neel-whatsapp-lines', 'WhatsApp day lines (today and yesterday): count, last reply, one time, Open chat');

    await filterChip(p, 'stage').click();
    await expect.poll(() => lineTexts(p), { timeout: 10_000 }).toEqual(want.slice(0, 4));
    check(`${NEEL}, owner: Activity reads ${texts.join(' / ')}; no separate "moved to Won/Lost" lines; Stage moves filter shows the 4 stage lines; each of the 2 WhatsApp day lines shows its time once (in the time under it: ${chat.map((c) => c.time).join(', ')}), none in its words`);
    await p.context().close();
  });
});

describe('T3: try to break the fold (custom board)', () => {
  it('owner (light): value and title in one save; then stage, then title, in two quick saves', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    await openRenewal(p, SAVE, 'details');
    const form = dealForm(p);
    await form.getByTestId('deal-value-input').fill('6500');
    await form.getByPlaceholder('Card title').fill(`${SAVE} v2`);
    await form.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.save)).title, { timeout: 15_000 }).toBe(`${SAVE} v2`);
    expect(Number((await dealRow(deal.save)).value)).toBe(6500);

    await openRenewal(p, `${SAVE} v2`, 'details');
    await dealForm(p).locator('select').filter({ has: p.locator('option', { hasText: 'Not renewing' }) }).selectOption({ label: 'Reminded' });
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.save)).stage_id, { timeout: 15_000 }).toBe(ren.Reminded);
    // Straight away, the title in a second save.
    await openRenewal(p, `${SAVE} v2`, 'details');
    await dealForm(p).getByPlaceholder('Card title').fill(`${SAVE} v3`);
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.save)).title, { timeout: 15_000 }).toBe(`${SAVE} v3`);

    await openRenewal(p, `${SAVE} v3`);
    const texts = await lineTexts(p);
    const times = await lineTimes(p);
    notes.push(`${SAVE}, owner: ${texts.join(' | ')}; times ${times.join(', ')}`);
    expect(texts).toEqual([
      `${A} renamed the card from “${SAVE} v2” to “${SAVE} v3”`,
      `${A} moved the card from Due soon to Reminded`,
      `${A} changed the value from ₹5,000 to ₹6,500`,
      `${A} renamed the card from “${SAVE}” to “${SAVE} v2”`,
      `${A} added the card`,
    ]);
    expect(times[2], 'value and title of one save: one instant').toBe(times[3]);
    expect(times[0], 'two saves: two instants').not.toBe(times[1]);
    await snap(p, 'owner', 'save-card-activity-light', `${SAVE} v3 (light): rename and stage (two saves, two lines), value and rename (one save)`);
    check(`${SAVE} (light): value ₹5,000 → ₹6,500 and the title in one save = two lines with the same time; stage Due soon → Reminded then the title in a second save straight after = two separate lines: ${texts.join(' / ')}`);
    await p.context().close();
  });

  it('SQL as the app writes it: fold in one transaction; no fold across people or transactions; one field twice', async () => {
    const owner = people.owner.id;
    // tx1: stage, then status won (one transaction, one person) -> one line.
    await asUser(owner, async () => {
      await sql.query(`UPDATE deals SET stage_id = $2 WHERE id = $1`, [deal.fold, ren.Reminded]);
      await sql.query(`UPDATE deals SET status = 'won' WHERE id = $1`, [deal.fold]);
    });
    // tx2: owner moves the stage, the admin marks it lost (one transaction, two people) -> two lines.
    await asUser(owner, async (as) => {
      await sql.query(`UPDATE deals SET stage_id = $2 WHERE id = $1`, [deal.fold, ren['Not renewing']]);
      await as(people.admin.id);
      await sql.query(`UPDATE deals SET status = 'lost' WHERE id = $1`, [deal.fold]);
    });
    // tx3 + tx4: reopen, then a stage move, back to back -> two lines.
    await asUser(owner, async () => {
      await sql.query(`UPDATE deals SET status = 'open' WHERE id = $1`, [deal.fold]);
    });
    await asUser(owner, async () => {
      await sql.query(`UPDATE deals SET stage_id = $2 WHERE id = $1`, [deal.fold, ren['Due soon']]);
    });
    // tx5: the value twice in one transaction -> two lines, newest first.
    await asUser(owner, async () => {
      await sql.query(`UPDATE deals SET value = 200 WHERE id = $1`, [deal.fold]);
      await sql.query(`UPDATE deals SET value = 300 WHERE id = $1`, [deal.fold]);
    });
    // tx6: title, then value, two statements in one transaction -> folded, two lines.
    await asUser(owner, async () => {
      await sql.query(`UPDATE deals SET title = $2 WHERE id = $1`, [deal.fold, `${FOLD} B`]);
      await sql.query(`UPDATE deals SET value = 400 WHERE id = $1`, [deal.fold]);
    });
    const r = await sql.query(`SELECT count(*)::int AS n FROM audit_log WHERE record_table='deals' AND record_id=$1 AND action='update'`, [deal.fold]);
    notes.push(`${FOLD}: ${r.rows[0].n} update entries in the log`);
    expect(r.rows[0].n).toBe(10);
    check(`${FOLD}: 10 update entries written as owner/admin in 6 transactions (stage+won; owner stage + admin lost; reopen; stage; value×2; title+value)`);
  });

  it('owner (dark): the fold card reads right, newest first', async () => {
    const p = await newPage(people.owner);
    await openRenewal(p, `${FOLD} B`);
    const texts = await lineTexts(p);
    notes.push(`${FOLD} B, owner: ${texts.join(' | ')}`);
    const want = [
      `${A} changed the value from ₹300 to ₹400`,
      `${A} renamed the card from “${FOLD}” to “${FOLD} B”`,
      `${A} changed the value from ₹200 to ₹300`,
      `${A} changed the value from ₹100 to ₹200`,
      `${A} moved the card from Not renewing to Due soon`,
      `${A} reopened the card`,
      `${AD} marked the card lost`,
      `${A} moved the card from Reminded to Not renewing`,
      `${A} marked the card won (from Due soon)`,
      `${A} added the card`,
    ];
    const misses = want.map((w, i) => (texts[i] === w ? null : `#${i}: wanted ${w}, got ${texts[i]}`)).filter(Boolean);
    expect(misses, 'lines in order').toEqual([]);
    expect(texts.length).toBe(want.length);
    await snap(p, 'owner', 'fold-card-activity', `${FOLD} B: folded won (from Due soon); admin's lost and owner's move stay two lines; reopen and move two lines; value twice; value+rename`);
    await filterChip(p, 'stage').click();
    await expect.poll(() => lineTexts(p), { timeout: 10_000 }).toEqual(want.slice(4, 9));
    await snap(p, 'owner', 'fold-filter-stage', 'Stage moves filter: the same five stage lines');
    check(`${FOLD} B, owner: ${texts.join(' / ')}. Only stage+won in one transaction by one person folded; two people in one transaction, and two transactions back to back, stayed separate; the Stage moves filter shows the same 5 stage lines`);
    await p.context().close();
  });

  it(`${CYCLES} won / reopen cycles (60 rows, one timestamp): the fold pair split by the page boundary joins up after Show older`, async () => {
    await asUser(people.owner.id, async () => {
      for (let i = 0; i < CYCLES; i++) {
        await sql.query(`UPDATE deals SET stage_id = $2 WHERE id = $1`, [deal.bulk, ren.Renewed]);
        await sql.query(`UPDATE deals SET status = 'won' WHERE id = $1`, [deal.bulk]);
        await sql.query(`UPDATE deals SET status = 'open', stage_id = $2 WHERE id = $1`, [deal.bulk, ren['Due soon']]);
      }
    });
    const p = await newPage(people.owner);
    await openRenewal(p, BULK);
    const WON = `${A} marked the card won (from Due soon)`;
    const REOPEN = `${A} reopened the card and moved it from Renewed to Due soon`;
    // Page 1: the newest 50 rows = 16 cycles (32 lines), a reopen, and a
    // "won" whose stage row is on page 2.
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 10_000 }).toBe(34);
    const first = await lineTexts(p);
    notes.push(`${BULK}, page 1 (${first.length}): last 3 = ${first.slice(-3).join(' | ')}`);
    expect(first.filter((t) => t === REOPEN).length).toBe(17);
    expect(first.filter((t) => t === WON).length).toBe(16);
    expect(first[33]).toBe(`${A} marked the card won`);
    const older = activity(p).getByTestId('card-activity-older');
    await older.scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'bulk-page1', `${BULK}: page 1 ends with "marked the card won" (its stage row is on page 2), then Show older`);

    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await p.route('**/api/data**', async (route) => {
      if (isOlderCall(route.request())) await held;
      await route.continue().catch(() => {});
    });
    await older.click();
    await activity(p).getByTestId('card-activity-skeleton').waitFor({ timeout: 10_000 });
    expect(await activity(p).innerText()).not.toMatch(/loading|waking up|please wait/i);
    release();
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 15_000 }).toBe(2 * CYCLES + 1);
    await p.unrouteAll({ behavior: 'ignoreErrors' });
    const all = await lineTexts(p);
    const ids = await lines(p).evaluateAll((els) => els.map((e) => e.getAttribute('data-message')));
    notes.push(`${BULK}, all (${all.length}): kinds ${JSON.stringify(ids.reduce((m, k) => ({ ...m, [k ?? '']: (m[k ?? ''] ?? 0) + 1 }), {} as Record<string, number>))}`);
    expect(all.filter((t) => t === WON).length, 'every won with its stage').toBe(CYCLES);
    expect(all.filter((t) => t === REOPEN).length, 'every reopen').toBe(CYCLES);
    expect(all.filter((t) => /moved the card from/.test(t) && !t.includes('reopened')), 'no stray stage lines').toEqual([]);
    expect(all.filter((t) => t === `${A} marked the card won`), 'no bare won').toEqual([]);
    expect(all[all.length - 1]).toBe(`${A} added the card`);
    for (let i = 0; i < 2 * CYCLES; i++) expect(all[i]).toBe(i % 2 === 0 ? REOPEN : WON);
    expect(await older.count()).toBe(0);
    await activity(p).locator('div.overflow-y-auto').last().evaluate((el) => el.scrollTo(0, el.scrollHeight * 0.75));
    await snap(p, 'owner', 'bulk-all', `${BULK}: after Show older, ${all.length} lines, won/reopen alternating, no stray stage lines`);
    check(`${BULK}: ${3 * CYCLES} updates in one transaction (one timestamp). Page 1 = 34 lines ending in a bare "marked the card won" (its stage row on page 2); Show older (a shimmer, no text) → ${all.length} lines: ${CYCLES}× "${WON}", ${CYCLES}× "${REOPEN}", alternating, then "added the card"; no duplicate, missing or stray "moved" line`);
    await p.context().close();
  });
});

describe('T2: lost reason edits', () => {
  it('set, changed (old → new), cleared, set again, changed to Other (custom text is refused by deals_lost_reason_check)', async () => {
    const owner = people.owner.id;
    const steps: [string, string | null][] = [
      ['status', null],
      ['price', 'price'],
      ['timing', 'timing'],
      ['clear', null],
      ['no_reply', 'no_reply'],
      ['other', 'other'],
    ];
    for (const [step, reason] of steps) {
      await asUser(owner, async () => {
        if (step === 'status') await sql.query(`UPDATE deals SET status = 'lost' WHERE id = $1`, [deal.lost]);
        else await sql.query(`UPDATE deals SET lost_reason = $2 WHERE id = $1`, [deal.lost, reason]);
      });
    }
    const p = await newPage(people.owner);
    await openRenewal(p, LOST);
    const texts = await lineTexts(p);
    notes.push(`${LOST}, owner: ${texts.join(' | ')}`);
    expect(texts).toEqual([
      `${A} changed why it was lost from Stopped replying to Other reason`,
      `${A} set why it was lost: Stopped replying`,
      `${A} cleared why it was lost (Not the right time)`,
      `${A} changed why it was lost from Too expensive to Not the right time`,
      `${A} set why it was lost: Too expensive`,
      `${A} marked the card lost`,
      `${A} added the card`,
    ]);
    await snap(p, 'owner', 'lost-reason-activity', `${LOST}: set, changed from → to, cleared (old value), set again, changed to Other reason`);
    await filterChip(p, 'edit').click();
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 10_000 }).toBe(5);
    await filterChip(p, 'stage').click();
    await expect.poll(() => lineTexts(p), { timeout: 10_000 }).toEqual([`${A} marked the card lost`]);
    check(`${LOST}: ${texts.join(' / ')}; the 5 reason lines are Edits, "marked the card lost" is the only Stage move`);
    await p.context().close();
  });
});

describe('R7: the card\'s contact linked, changed, unlinked', () => {
  it('owner changes the contact in the form; then unlinks and links again (SQL: no screen unlinks)', async () => {
    const p = await newPage(people.owner);
    await openRenewal(p, LINK, 'details');
    const sel = dealForm(p).locator('select').filter({ has: p.locator('option', { hasText: 'Select a contact' }) });
    await sel.selectOption({ label: HARSH });
    await dealForm(p).getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(async () => (await dealRow(deal.link)).contact_id, { timeout: 15_000 }).toBe(harsh);
    await p.context().close();
    await asUser(people.owner.id, async () => {
      await sql.query(`UPDATE deals SET contact_id = NULL WHERE id = $1`, [deal.link]);
    });
    await asUser(people.owner.id, async () => {
      await sql.query(`UPDATE deals SET contact_id = $2 WHERE id = $1`, [deal.link, ira2]);
    });
    check(`Owner: ${LINK} contact ${IRA2} → ${HARSH} in the card form (saved); then unlinked, then linked to ${IRA2} again (SQL as the owner)`);
  });

  it('owner sees the names; the agent sees "another contact" for the one they can\'t see', async () => {
    const p = await newPage(people.owner);
    await openRenewal(p, LINK);
    const texts = await lineTexts(p);
    notes.push(`${LINK}, owner: ${texts.join(' | ')}`);
    expect(texts).toEqual([
      `${A} linked the card to ${IRA2}`,
      `${A} unlinked the card from ${HARSH}`,
      `${A} linked the card to ${HARSH} instead of ${IRA2}`,
      `${AG} added the card`,
    ]);
    await snap(p, 'owner', 'link-card-owner', `${LINK}, owner: linked to ${IRA2}, unlinked from ${HARSH}, linked to ${HARSH} instead of ${IRA2}`);
    await p.context().close();

    const q = await newPage(people.agent, { phone: true, scheme: 'light' });
    await openRenewal(q, LINK);
    const agentTexts = await lineTexts(q);
    notes.push(`${LINK}, agent: ${agentTexts.join(' | ')}`);
    expect(agentTexts).toEqual([
      `${A} linked the card to ${IRA2}`,
      `${A} unlinked the card from another contact`,
      `${A} linked the card to another contact instead of ${IRA2}`,
      `${AG} added the card`,
    ]);
    expect(agentTexts.join(' ')).not.toContain(HARSH);
    const small = await smallTargets(q, '[data-testid="card-activity"]');
    notes.push(`Phone, agent, ${LINK} Activity, under 44x44: ${small.join(', ') || 'none'}`);
    expect(small).toEqual([]);
    await snap(q, 'agent', 'phone-link-card-agent', `Phone (light), agent: "another contact" in place of ${HARSH}`);
    check(`${LINK}: owner reads ${texts.join(' / ')}; the agent (phone, light) reads ${agentTexts.join(' / ')}; ${HARSH}'s name is not on the agent's screen; every tap target ≥ 44px`);
    await q.context().close();
  });
});

describe('R6: a Flow that adds a tag', () => {
  it('a WhatsApp message with the keyword starts the flow; the card says "Automation: <flow name>"', async () => {
    expect(await whatsappMessage('Hi! flowtest please', FARAH_PHONE, FARAH)).toBe(200);
    const contactId = await expect
      .poll(async () => (await sql.query(`SELECT id FROM contacts WHERE account_id=$1 AND phone LIKE $2`, [people.owner.accountId, `%${FARAH_PHONE}`])).rows[0]?.id ?? null, { timeout: 15_000 })
      .not.toBeNull()
      .then(async () => (await sql.query(`SELECT id FROM contacts WHERE account_id=$1 AND phone LIKE $2`, [people.owner.accountId, `%${FARAH_PHONE}`])).rows[0].id as string);
    await expect
      .poll(async () => Number((await sql.query(`SELECT count(*) FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=$1 AND t.name=$2`, [contactId, FLOW_TAG])).rows[0].count), { timeout: 20_000 })
      .toBe(1);
    const log = await sql.query(
      `SELECT action, actor_user_id, actor_kind, actor_label FROM audit_log WHERE account_id=$1 AND record_table='contacts' AND record_id=$2 AND action='tag_added'`,
      [people.owner.accountId, contactId],
    );
    notes.push(`Flow tag audit entries: ${JSON.stringify(log.rows)}`);
    expect(log.rows.map((r) => [r.actor_kind, r.actor_label])).toEqual([['automation', FLOW]]);
    const runs = await sql.query(`SELECT status FROM flow_runs WHERE contact_id=$1`, [contactId]);
    notes.push(`Flow runs for ${FARAH}: ${JSON.stringify(runs.rows)}`);

    const p = await newPage(people.owner);
    await openOpportunityActivity(p, FARAH);
    const texts = await lineTexts(p);
    notes.push(`${FARAH}, owner: ${texts.join(' | ')}`);
    expect(texts).toContain(`Automation: ${FLOW} added the tag ${FLOW_TAG}`);
    await snap(p, 'owner', 'flow-tag-activity', `${FARAH}: "Automation: ${FLOW} added the tag ${FLOW_TAG}" (the flow ran from the WhatsApp webhook)`);
    check(`Flow "${FLOW}" (keyword "flowtest", set_tag node) started by a signed WhatsApp webhook message from ${FARAH}: the tag ${FLOW_TAG} was added, its log entry has actor_kind automation and label "${FLOW}", and her card's Activity reads: ${texts.join(' / ')}`);
    await p.context().close();
  });
});

describe('R2: coaching clients linked to an agent\'s card by deal_id', () => {
  const leaks = (body: string) =>
    ['SECRETGOAL', '93.7', '71.3', '69.9', 'goal', 'weight'].filter((s) => body.includes(s));

  it('agent: the hidden client shows nothing, and the response body holds no goal or weight', async () => {
    const p = await newPage(people.agent);
    const bodies: { url: string; status: number; body: string }[] = [];
    p.on('response', async (r) => {
      if (isActivityCall(r.request())) bodies.push({ url: r.url(), status: r.status(), body: await r.text().catch(() => '') });
    });
    await openRenewal(p, SECRET);
    const texts = await lineTexts(p);
    notes.push(`${SECRET}, agent: ${texts.join(' | ')}`);
    expect(texts).toEqual([`${AG} added the card`]);
    for (const f of ['edit', 'all'] as const) {
      await filterChip(p, f).click();
      await p.waitForTimeout(800);
    }
    await settle(p);
    expect(bodies.length).toBeGreaterThanOrEqual(3);
    for (const b of bodies) {
      expect(b.status).toBe(200);
      expect(leaks(b.body), 'nothing of the client in the response').toEqual([]);
      expect(b.body).not.toContain(SECRET_PKG);
      expect(b.body).not.toContain('coaching_clients');
    }
    notes.push(`Agent's card_activity responses for ${SECRET}: ${bodies.map((b) => `${b.status} ${b.body.length}B`).join(', ')}; first body: ${bodies[0]?.body.slice(0, 600)}`);
    await snap(p, 'agent', 'secret-card-agent', `Agent: ${SECRET} shows only "added the card" (its client, of a contact they can't see, is left out)`);
    // Directly too, every filter.
    for (const f of ['all', 'edit', 'stage', 'note', 'message', 'call']) {
      const r = await people.agent.db.rpc('card_activity', { p_deal_id: deal.secret, p_filter: f, p_tz: 'Asia/Kolkata' });
      expect(r.error).toBeNull();
      const s = JSON.stringify(r.data);
      expect(leaks(s), `rpc ${f}`).toEqual([]);
      expect(s).not.toContain('coaching_clients');
    }
    check(`Agent opens ${SECRET} (linked by deal_id to the coaching client of a contact they can't see, goal and weights set and edited): one line, "added the card"; ${bodies.length} card_activity responses read in the browser (All, Edits, All) and 6 direct calls (every filter) hold no "coaching_clients", package, goal, "weight", 93.7, 71.3 or 69.9`);
    await p.context().close();
  });

  it('agent: a client they coach shows (made a client, paused), still with no goal or weight in the body', async () => {
    const p = await newPage(people.agent);
    const bodies: string[] = [];
    p.on('response', async (r) => {
      if (isActivityCall(r.request())) bodies.push(await r.text().catch(() => ''));
    });
    await openRenewal(p, COACHED);
    const texts = await lineTexts(p);
    notes.push(`${COACHED}, agent: ${texts.join(' | ')}`);
    expect(texts).toEqual([`${A} set the client to paused`, `${A} made them a coaching client: ${AGENT_PKG}`, `${AG} added the card`]);
    await settle(p);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    for (const b of bodies) expect(leaks(b)).toEqual([]);
    await snap(p, 'agent', 'coached-card-agent', `Agent: ${COACHED}: the client they coach shows (made a client, paused)`);
    check(`Agent opens ${COACHED} (a client of a hidden contact, coached by the agent): "${texts.join(' / ')}"; the response body has no goal or weight`);
    await p.context().close();
  });

  it('owner sees the hidden client\'s lines; the body is trimmed of goal and weight for them too', async () => {
    const p = await newPage(people.owner, { scheme: 'light' });
    const bodies: string[] = [];
    p.on('response', async (r) => {
      if (isActivityCall(r.request())) bodies.push(await r.text().catch(() => ''));
    });
    await openRenewal(p, SECRET);
    const texts = await lineTexts(p);
    notes.push(`${SECRET}, owner: ${texts.join(' | ')}`);
    expect(texts).toEqual([`${A} set the client to paused`, `${A} made them a coaching client: ${SECRET_PKG}`, `${AG} added the card`]);
    await settle(p);
    for (const b of bodies) expect(leaks(b)).toEqual([]);
    await snap(p, 'owner', 'secret-card-owner-light', `Owner (light): ${SECRET}: the client lines show for the owner`);
    check(`Owner opens ${SECRET}: "${texts.join(' / ')}"; the body has no goal or weight (trimmed for everyone)`);
    await p.context().close();
  });
});

describe('T1: filter chips', () => {
  it('laptop 1440px: all six in view; in the Opportunity sheet they wrap, Messages on a second row; in the card form', async () => {
    const p = await newPage(people.owner);
    await openOpportunityActivity(p, NEEL);
    const sheet = await chipBoxes(p);
    notes.push(`Laptop, Opportunity sheet chips: ${JSON.stringify(sheet)}`);
    expect(sheet.chips.map((c) => c.text)).toEqual(['All', 'Stage moves', 'Edits', 'Notes', 'Calls', 'Messages']);
    expect(sheet.wrap).toBe('wrap');
    expect(sheet.chips.filter((c) => c.right > sheet.width + 1 || c.left < -1 || c.w === 0), 'cut off').toEqual([]);
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth + 1);
    const allTop = sheet.chips[0].top;
    const msg = sheet.chips[5];
    notes.push(`Opportunity sheet: Messages chip top ${msg.top} vs All ${allTop} (row ${msg.top > allTop + 4 ? 2 : 1})`);
    expect(msg.top, 'Messages on the second row').toBeGreaterThan(allTop + 4);
    await activity(p).locator('[role="group"]').first().scrollIntoViewIfNeeded();
    await snap(p, 'owner', 'chips-laptop-sheet', 'Laptop 1440px, Opportunity sheet: six chips, wrapped (Messages on the second row)');
    await p.context().close();

    const q = await newPage(people.owner, { scheme: 'light' });
    await openRenewal(q, LOST);
    const form = await chipBoxes(q);
    notes.push(`Laptop, card form chips: ${JSON.stringify(form)}`);
    expect(form.chips.filter((c) => c.right > form.width + 1 || c.w === 0), 'cut off').toEqual([]);
    const rows = new Set(form.chips.map((c) => c.top)).size;
    await snap(q, 'owner', 'chips-laptop-form-light', `Laptop 1440px, card form (light): six chips in view (${rows} row${rows > 1 ? 's' : ''})`);
    check(`Laptop 1440px: Opportunity sheet chips wrap (flex-wrap), all six in view, Messages on the second row (top ${msg.top}px vs ${allTop}px); card form: all six in view in ${rows} row(s)`);
    await q.context().close();
  });

  it('phone 390px: one sideways row of 44px chips; what is cut off, and whether anything hints at it', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await openOpportunityActivity(p, NEEL);
    const row = await chipBoxes(p);
    notes.push(`Phone chips: ${JSON.stringify(row)}`);
    expect(row.wrap).toBe('nowrap');
    expect(new Set(row.chips.map((c) => c.top)).size, 'one row').toBe(1);
    for (const c of row.chips) expect(c.h, `${c.text} height`).toBeGreaterThanOrEqual(TAP_MIN);
    const cut = row.chips.filter((c) => c.right > row.width + 1).map((c) => `${c.text} (${c.left}–${c.right} of ${row.width})`);
    // Any hint that more chips are off to the side: a fade mask on the row, or an overlay next to it.
    const overlay = await activity(p)
      .locator('[role="group"]')
      .first()
      .evaluate((g) => {
        const parent = g.parentElement!;
        const sibs = Array.from(parent.children).filter((el) => el !== g);
        const grad = sibs.filter((el) => /gradient/.test(getComputedStyle(el).backgroundImage)).length;
        const pseudo = ['::before', '::after'].filter((ps) => /gradient/.test(getComputedStyle(g, ps).backgroundImage)).length;
        return { grad, pseudo, scrollbar: getComputedStyle(g).scrollbarWidth };
      });
    notes.push(`Phone chip row: cut off ${cut.join(', ') || 'none'}; mask ${row.mask}; overlay ${JSON.stringify(overlay)}`);
    await snap(p, 'viewer', 'chips-phone-start', `Phone: chip row at rest (${cut.length ? `cut: ${cut.join(', ')}` : 'nothing cut'})`);
    if (cut.length && row.mask === 'none' && !overlay.grad && !overlay.pseudo) {
      findings.push(
        `Low (T1, phone): at 390px the chip row is ${row.scrollWidth}px wide in a ${row.clientWidth}px box; ${cut.join(', ')} ${cut.length > 1 ? 'are' : 'is'} cut at the right edge with the scrollbar hidden and no fade or arrow, so it is not obvious the row scrolls (the half-shown chip is the only cue). Swiping reaches it.`,
      );
    }
    // Swiping sideways reaches the last chip, and it works.
    await activity(p).locator('[role="group"]').first().evaluate((g) => g.scrollTo({ left: g.scrollWidth }));
    await p.waitForTimeout(300);
    const msg = filterChip(p, 'message');
    const mb = (await msg.boundingBox())!;
    expect(mb.x + mb.width).toBeLessThanOrEqual(PHONE.width + 1);
    await msg.tap();
    await expect(msg.getAttribute('aria-pressed')).resolves.toBe('true');
    await expect.poll(async () => (await lineTexts(p)).length, { timeout: 10_000 }).toBe(2);
    const doc = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(doc).toBeLessThanOrEqual(1);
    await snap(p, 'viewer', 'chips-phone-scrolled', 'Phone: chip row swiped to the end, Messages tapped (2 WhatsApp day lines)');
    check(`Phone 390px (viewer, dark): chips stay one row (nowrap), each ${Math.min(...row.chips.map((c) => c.h))}px+ tall; row ${row.scrollWidth}px in ${row.clientWidth}px, cut at rest: ${cut.join(', ') || 'none'}; hint: mask ${row.mask}, gradient overlays ${overlay.grad + overlay.pseudo}, scrollbar ${overlay.scrollbar}; swiping reaches Messages and tapping it filters to the 2 WhatsApp lines; the page itself doesn't scroll sideways`);
    await p.context().close();
  });
});

describe('regression sweep', () => {
  it('admin (laptop, light): shimmer while the history loads (no text), then Neel\'s lines; hand cursor', async () => {
    const p = await newPage(people.admin, { scheme: 'light' });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await p.route('**/api/data**', async (route) => {
      if (isActivityCall(route.request())) await held;
      await route.continue().catch(() => {});
    });
    await p.goto(`${app()}/boards`);
    await p.getByRole('button', { name: `Open ${NEEL}`, exact: true }).click({ timeout: 20_000 });
    await p.getByTestId('enquiry-tab-activity').click();
    await activity(p).getByTestId('card-activity-skeleton').waitFor({ timeout: 10_000 });
    const text = await activity(p).innerText();
    expect(text).not.toMatch(/loading|waking up|please wait/i);
    await snap(p, 'admin', 'shimmer-light', 'Admin (light): the Activity tab while it loads: a shimmer, no loading text', { settle: false });
    release();
    await lines(p).first().waitFor({ timeout: 15_000 });
    await p.unrouteAll({ behavior: 'ignoreErrors' });
    expect((await lineTexts(p)).length).toBe(7);
    expect(await notPointer(p, '[data-testid="enquiry-detail"]')).toEqual([]);
    await snap(p, 'admin', 'neel-activity-light', `Admin (light): ${NEEL}'s 7 lines`);
    check(`Admin (laptop, light): while the history loads the tab shows a shimmer and no text ("${text.replace(/\s+/g, ' ').slice(0, 60)}"); then all 7 of ${NEEL}'s lines; every button, tab and link in the sheet has the hand cursor`);
    await p.context().close();
  });

  it('viewer (phone, dark) and agent (laptop, dark): open what they may; 44px taps; hand cursor', async () => {
    const p = await newPage(people.viewer, { phone: true });
    await openRenewal(p, `${FOLD} B`);
    expect((await lineTexts(p)).length).toBe(10);
    const small = await smallTargets(p, '[role="dialog"]');
    notes.push(`Phone, viewer, card form, under 44x44: ${small.join(', ') || 'none'}`);
    expect(await smallTargets(p, '[data-testid="card-activity"]')).toEqual([]);
    await snap(p, 'viewer', 'phone-fold-card-dark', `Phone (dark), viewer: ${FOLD} B, all 10 lines`);
    await p.context().close();

    const q = await newPage(people.agent);
    await q.goto(`${app()}/boards?board=${renewalsId}`);
    await boardCard(q, LINK).waitFor({ timeout: 20_000 });
    await settle(q);
    for (const t of [SAVE, FOLD, LOST, BULK]) expect(await boardCard(q, t).count(), `${t} hidden from the agent`).toBe(0);
    await openRenewal(q, COACHED);
    expect(await notPointer(q, '[role="dialog"]')).toEqual([]);
    await snap(q, 'agent', 'renewals-agent-dark', 'Agent (laptop, dark): their card form Activity');
    check(`Viewer (phone, dark): ${FOLD} B's 10 lines, Activity tap targets ≥ 44px (other card-form controls under 44px: ${small.length ? small.join('; ') : 'none'}); agent (laptop, dark): owner-only cards not on the board, own card's Activity opens, hand cursor on every control`);
    await q.context().close();
  });

  it('no repeated history calls over 20 s idle (owner, card form)', async () => {
    const p = await newPage(people.owner);
    const calls: number[] = [];
    let data = 0;
    p.on('request', (r) => {
      if (r.url().includes('/api/data')) data += 1;
      if (isActivityCall(r)) calls.push(Date.now());
    });
    await openRenewal(p, `${FOLD} B`);
    await settle(p);
    const before = calls.length;
    const dataBefore = data;
    await p.waitForTimeout(20_000);
    notes.push(`Idle 20 s on the card form's Activity: card_activity ${before} → ${calls.length}; all /api/data ${dataBefore} → ${data}`);
    expect(before).toBe(1);
    expect(calls.length - before).toBe(0);
    check(`Idle 20 s with ${FOLD} B's Activity open: ${calls.length - before} more card_activity calls (other /api/data calls while idle: ${data - dataBefore})`);
    await p.context().close();
  });
});

describe('the whole run', () => {
  it('had no uncaught page errors', () => {
    check(`Uncaught page errors in the run: ${pageErrors.length}`);
    expect(pageErrors).toEqual([]);
  });
});
