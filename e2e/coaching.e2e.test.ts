// The coaching area end to end, against the production build: a new
// WhatsApp message opens an enquiry, the coach works it on the board and
// makes the person a client, the client fills in their weekly check-in
// from the link (answers and progress photos), the coach reviews it, the
// food diary and the scheduled sending work, and a second coach can see
// none of it.
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';

import { encrypt } from '@/lib/whatsapp/encryption';

import { anonymous, createCoach, pgClient, type Coach } from './session';

let coach: Coach;
let other: Coach;
const sql = pgClient();

const PHONE = `9198${String(Date.now()).slice(-8)}`;
const NAME = 'Riya Sharma';
const PNID = `e2e-pnid-${randomUUID().slice(0, 8)}`;

let pipelineId: string;
let stages: Record<string, string>;
let contactId: string;
let dealId: string;
let clientId: string;
let token: string;
let submissionId: string;

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function eventually<T>(fn: () => Promise<T | null | undefined>, ms = 15_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Answers that pass every default question. */
function answersFor(questions: Array<{ id: string; type: string; options?: string[] }>) {
  const a: Record<string, unknown> = {};
  for (const q of questions) {
    if (q.type === 'number') a[q.id] = q.id === 'weight' ? 72.4 : 4;
    else if (q.type === 'scale') a[q.id] = 7;
    else if (q.type === 'choice') a[q.id] = q.options?.[0];
    else if (q.type === 'yesno') a[q.id] = true;
    else a[q.id] = 'Felt strong this week';
  }
  return a;
}

/** The presigned S3 URL, sent path-style to the local fake. */
function toFakeS3(url: string) {
  const u = new URL(url);
  const bucket = u.hostname.split('.')[0];
  return `${inject('e2e').fake}/${bucket}${u.pathname}${u.search}`;
}

beforeAll(async () => {
  await sql.connect();
  coach = await createCoach('Asha Coach');
  other = await createCoach('Other Coach');
  // The coach's WhatsApp number, as connecting it in Settings stores it.
  await sql.query(
    `INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status, connected_at)
     VALUES ($1, $2, $3, $4, 'connected', now())`,
    [coach.id, coach.accountId, PNID, encrypt('e2e-token-meta-will-refuse')]
  );
});

afterAll(async () => {
  await sql.end();
});

describe('a new WhatsApp message', () => {
  it('opens an enquiry on the board', async () => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'e2e-waba', changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
        contacts: [{ profile: { name: NAME }, wa_id: PHONE }],
        messages: [{ from: PHONE, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hi, how much is your 12 week coaching?' } }],
      } }] }],
    });
    const sig = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
    const res = await anonymous('/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
      body,
    });
    expect(res.status).toBe(200);

    const pid = await coach.db.rpc('ensure_enquiries_pipeline', { p_account_id: coach.accountId });
    expect(pid.error).toBeNull();
    pipelineId = pid.data as string;
    const st = await coach.db.from('pipeline_stages').select('id, stage_key').eq('pipeline_id', pipelineId);
    stages = Object.fromEntries((st.data as Array<{ id: string; stage_key: string }>).map((s) => [s.stage_key, s.id]));
    expect(Object.keys(stages).sort()).toEqual(['call_booked', 'lost', 'new', 'payment_pending', 'replied', 'won']);

    const deal = await eventually(async () => {
      const r = await coach.db
        .from('deals')
        .select('id, stage_id, status, contact_id, contact:contacts(id, name, phone)')
        .eq('pipeline_id', pipelineId)
        .eq('status', 'open');
      return (r.data as Array<Record<string, unknown>> | null)?.find(
        (d) => (d.contact as { phone?: string })?.phone?.replace(/\D/g, '') === PHONE
      );
    });
    expect(deal.stage_id).toBe(stages.new);
    expect((deal.contact as { name: string }).name).toBe(NAME);
    dealId = deal.id as string;
    contactId = deal.contact_id as string;
  });

  it('does not open a second enquiry for the next message', async () => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'e2e-waba', changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '15550001111', phone_number_id: PNID },
        contacts: [{ profile: { name: NAME }, wa_id: PHONE }],
        messages: [{ from: PHONE, id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Also, do you do diet plans?' } }],
      } }] }],
    });
    const sig = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
    const res = await anonymous('/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
      body,
    });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 1500));
    const r = await coach.db.from('deals').select('id').eq('pipeline_id', pipelineId).eq('contact_id', contactId);
    expect(r.data).toHaveLength(1);
  });

  it('refuses a webhook call with a bad signature', async () => {
    const res = await anonymous('/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' },
      body: '{}',
    });
    expect(res.status).toBe(401);
  });
});

describe('the Enquiries board', () => {
  it('moves the card the way a drag does, and records a lost reason', async () => {
    const move = await coach.db.from('deals').update({ stage_id: stages.call_booked, status: 'open', lost_reason: null }).eq('id', dealId);
    expect(move.error).toBeNull();

    // A second enquiry, added by hand from a contact, then marked lost.
    const c = await coach.db.from('contacts').insert({ user_id: coach.id, account_id: coach.accountId, phone: '919811112222', name: 'Karan Mehta' }).select('id').single();
    expect(c.error).toBeNull();
    const add = await coach.db.from('deals').insert({
      user_id: coach.id, account_id: coach.accountId, pipeline_id: pipelineId, stage_id: stages.new,
      contact_id: (c.data as { id: string }).id, title: 'Karan Mehta', value: 0, status: 'open',
    }).select('id').single();
    expect(add.error).toBeNull();
    const lost = await coach.db.from('deals')
      .update({ stage_id: stages.lost, status: 'lost', lost_reason: 'price' })
      .eq('id', (add.data as { id: string }).id).select('status, lost_reason').single();
    expect(lost.data).toEqual({ status: 'lost', lost_reason: 'price' });

    // Only the four reasons on the form are accepted.
    const bad = await coach.db.from('deals').update({ lost_reason: 'because' }).eq('id', (add.data as { id: string }).id);
    expect(bad.error).not.toBeNull();
  });

  it('makes the enquiry a client and closes it as won', async () => {
    const today = new Date();
    const start = new Date(today.getTime() - 14 * 86_400_000).toISOString().slice(0, 10);
    const res = await coach.fetch('/api/coaching/clients', json({
      contactId, dealId, packageName: '12-week fat loss', startDate: start, lengthWeeks: 12,
      checkinWeekday: 0, checkinTime: '09:00', goal: 'Lose 6 kg before the wedding',
      startWeightKg: 74, goalWeightKg: 68, welcomeMessage: null, sendWelcome: false,
    }));
    expect(res.status).toBe(201);
    const made = await res.json();
    clientId = made.clientId ?? made.client?.id ?? made.id;
    expect(clientId).toMatch(/^[0-9a-f-]{36}$/);

    const deal = await coach.db.from('deals').select('status, stage_id').eq('id', dealId).single();
    expect(deal.data).toEqual({ status: 'won', stage_id: stages.won });

    const again = await coach.fetch('/api/coaching/clients', json({
      contactId, packageName: 'Again', startDate: start, lengthWeeks: 4, checkinWeekday: 0, checkinTime: '09:00',
    }));
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe('already_client');
  });

  it('turns away a bad form', async () => {
    const res = await coach.fetch('/api/coaching/clients', json({ contactId, packageName: '', startDate: 'soon' }));
    expect(res.status).toBe(400);
  });
});

describe('the client profile and their check-in link', () => {
  it('shows the client and their profile page', async () => {
    const row = await coach.db.from('coaching_clients')
      .select('id, status, package_name, length_weeks, start_weight_kg, goal_weight_kg, contact:contacts(name)')
      .eq('id', clientId).single();
    expect(row.data).toMatchObject({ status: 'active', package_name: '12-week fat loss', length_weeks: 12 });
    const page = await coach.fetch(`/clients/${clientId}`);
    expect(page.status).toBe(200);
  });

  it('gives the coach a link to copy when WhatsApp cannot send it', async () => {
    const sendRes = await coach.fetch(`/api/coaching/clients/${clientId}/checkin`, json({ send: true }));
    expect(sendRes.status).toBe(200);
    const sent = await sendRes.json();
    // The test WhatsApp number has no working token, so it can't go out
    // and the profile copies the link instead.
    expect(sent.sent).toBe(false);
    expect(sent.link).toMatch(/\/c\/[\w-]+$/);

    const copyRes = await coach.fetch(`/api/coaching/clients/${clientId}/checkin`, json({ send: false }));
    const copy = await copyRes.json();
    expect(copy.submissionId).toBe(sent.submissionId);
    token = new URL(copy.link).pathname.split('/').pop()!;
    submissionId = copy.submissionId;
  });

  it('opens the client page from the link without signing in', async () => {
    const page = await anonymous(`/c/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag') ?? (await page.text())).toMatch(/noindex/);
    const gone = await anonymous(`/api/checkin/${'x'.repeat(43)}`);
    expect(gone.status).toBe(404);
  });

  it('lets the client fill it in: answers, three photos and a note', async () => {
    const view = await (await anonymous(`/api/checkin/${token}`)).json();
    expect(view).toMatchObject({ status: 'open', clientFirstName: 'Riya' });
    expect(view).not.toHaveProperty('accountId');
    expect(view.questions.length).toBeGreaterThanOrEqual(8);
    const answers = answersFor(view.questions);

    // Next, Next, ...: each step saves a draft.
    const draft = await anonymous(`/api/checkin/${token}`, json({ answers: { weight: '72,4' }, photos: [], note: null, submit: false }));
    expect(draft.status).toBe(200);

    // Out-of-range answers come back with the fields to fix.
    const wrong = await anonymous(`/api/checkin/${token}`, json({ answers: { ...answers, energy: 11 }, photos: [], note: null, submit: true }));
    expect(wrong.status).toBe(400);
    expect(Object.keys((await wrong.json()).errors)).toContain('energy');

    const photos: Array<{ slot: string; key: string }> = [];
    for (const slot of ['front', 'side', 'back']) {
      const bytes = Buffer.from(`fake-jpeg-${slot}`);
      const up = await anonymous(`/api/checkin/${token}/upload`, json({ contentType: 'image/jpeg', size: bytes.length }));
      expect(up.status).toBe(200);
      const target = await up.json();
      expect(target.key.startsWith(`${coach.accountId}/progress-photos/`)).toBe(true);
      const put = await fetch(toFakeS3(target.url), { method: target.method ?? 'PUT', headers: target.headers, body: bytes });
      expect(put.status).toBe(200);
      photos.push({ slot, key: target.key });
    }
    // A photo key from another account is refused.
    const stolen = await anonymous(`/api/checkin/${token}`, json({ answers, photos: [{ slot: 'front', key: `${other.accountId}/progress-photos/x` }], note: null, submit: true }));
    expect(stolen.status).toBe(400);

    const big = await anonymous(`/api/checkin/${token}/upload`, json({ contentType: 'image/jpeg', size: 50 * 1024 * 1024 }));
    expect(big.status).toBe(400);

    const submit = await anonymous(`/api/checkin/${token}`, json({ answers, photos, note: 'Missed one workout, back on track', submit: true }));
    expect(submit.status).toBe(200);
    expect((await submit.json()).status).toBe('submitted');

    const after = await (await anonymous(`/api/checkin/${token}`)).json();
    expect(after.status).toBe('submitted');
    expect(after.answers.weight).toBe(72.4);
    expect(after.photos).toHaveLength(3);

    const photo = await anonymous(`/api/checkin/${token}/photo?slot=side`);
    expect(photo.status).toBe(302);
    const img = await fetch(toFakeS3(photo.headers.get('location')!));
    expect(Buffer.from(await img.arrayBuffer()).toString()).toBe('fake-jpeg-side');
  });

  it('puts it in the coach\'s Check-ins queue to review', async () => {
    const q = await coach.db.from('checkin_submissions')
      .select('id, status, answers, client_note, client_id')
      .eq('status', 'submitted');
    const mine = (q.data as Array<Record<string, unknown>>).find((s) => s.id === submissionId);
    expect(mine).toMatchObject({ client_id: clientId, client_note: 'Missed one workout, back on track' });
    expect((await coach.fetch('/check-ins')).status).toBe(200);
  });

  it('lets the coach mark it reviewed with feedback', async () => {
    const res = await coach.fetch(`/api/coaching/checkins/${submissionId}/review`, json({ feedback: 'Great week, keep protein up', send: false }));
    expect(res.status).toBe(200);
    const row = await coach.db.from('checkin_submissions').select('status, feedback, reviewed_at').eq('id', submissionId).single();
    expect(row.data).toMatchObject({ status: 'reviewed', feedback: 'Great week, keep protein up' });
    expect((row.data as { reviewed_at: string | null }).reviewed_at).not.toBeNull();
    // Once done, the link can't issue a new check-in for the same week.
    const again = await coach.fetch(`/api/coaching/clients/${clientId}/checkin`, json({ send: false }));
    expect(again.status).toBe(409);
  });

  it('puts it back in the queue when the client changes an answer later', async () => {
    const view = await (await anonymous(`/api/checkin/${token}`)).json();
    const res = await anonymous(`/api/checkin/${token}`, json({ answers: { ...view.answers, weight: 72.1 }, photos: view.photos, note: view.clientNote, submit: true }));
    expect(res.status).toBe(200);
    const row = await coach.db.from('checkin_submissions').select('status, reviewed_at').eq('id', submissionId).single();
    expect(row.data).toMatchObject({ status: 'submitted', reviewed_at: null });
  });
});

describe('the food diary', () => {
  it('lets the coach move a photo to another meal or to progress photos', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const ins = await sql.query(
      `INSERT INTO food_log_entries (account_id, client_id, log_date, meal, storage_key, mime_type, taken_at)
       VALUES ($1, $2, $3, 'breakfast', $4, 'image/jpeg', now()) RETURNING id`,
      [coach.accountId, clientId, today, `${coach.accountId}/food-log/e2e.jpg`]
    );
    const id = ins.rows[0].id as string;
    const moved = await coach.fetch(`/api/coaching/food/${id}`, { ...json({ meal: 'lunch' }), method: 'PATCH' });
    expect(moved.status).toBe(200);
    const row = await coach.db.from('food_log_entries').select('meal').eq('id', id).single();
    expect(row.data).toEqual({ meal: 'lunch' });

    const prog = await coach.fetch(`/api/coaching/food/${id}`, { ...json({ progress: true }), method: 'PATCH' });
    expect(prog.status).toBe(200);
    const gone = await coach.db.from('food_log_entries').select('id').eq('id', id);
    expect(gone.data).toHaveLength(0);
  });
});

describe('pause, resume and settings', () => {
  it('pauses and resumes a client', async () => {
    const p = await coach.db.from('coaching_clients').update({ status: 'paused', paused_at: new Date().toISOString() }).eq('id', clientId).select('status').single();
    expect(p.data).toEqual({ status: 'paused' });
    const r = await coach.db.from('coaching_clients').update({ status: 'active', paused_at: null }).eq('id', clientId).select('status').single();
    expect(r.data).toEqual({ status: 'active' });
  });

  it('saves the Coaching settings', async () => {
    const res = await coach.db.from('coach_progress_settings').upsert(
      { account_id: coach.accountId, checkin_weekday: 0, checkin_time: '09:00', timezone: 'Asia/Kolkata', checkin_reminder: true },
      { onConflict: 'account_id' }
    ).select('checkin_weekday, timezone').single();
    expect(res.error).toBeNull();
    expect(res.data).toEqual({ checkin_weekday: 0, timezone: 'Asia/Kolkata' });
  });
});

describe('the scheduled job', () => {
  it('refuses callers without the cron secret', async () => {
    const res = await anonymous('/api/automations/cron');
    expect(res.status).toBe(401);
  });

  it('issues the check-ins that are due', async () => {
    // A client whose check-in day is today, at midnight India time.
    const weekday = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' })
      .formatToParts(new Date()).find((p) => p.type === 'weekday')!.value === 'Sun' ? 0 : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      .indexOf(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date())));
    const c = await coach.db.from('contacts').insert({ user_id: coach.id, account_id: coach.accountId, phone: '919833334444', name: 'Neha Rao' }).select('id').single();
    const start = new Date(Date.now() - 21 * 86_400_000).toISOString().slice(0, 10);
    const made = await coach.fetch('/api/coaching/clients', json({
      contactId: (c.data as { id: string }).id, packageName: 'Strength', startDate: start, lengthWeeks: 8,
      checkinWeekday: weekday, checkinTime: '00:00', sendWelcome: false,
    }));
    expect(made.status).toBe(201);
    const body = await made.json();
    const nehaId = body.clientId ?? body.client?.id ?? body.id;

    const res = await anonymous('/api/automations/cron', { headers: { authorization: `Bearer ${inject('e2e').cronSecret}` } });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.coaching).toBeDefined();
    expect(out.coaching.sent + out.coaching.failed).toBeGreaterThanOrEqual(1);

    const subs = await coach.db.from('checkin_submissions').select('id, week_number, status').eq('client_id', nehaId);
    expect((subs.data as unknown[]).length).toBe(1);

    // A second run the same day sends nothing new to her.
    await anonymous('/api/automations/cron', { headers: { authorization: `Bearer ${inject('e2e').cronSecret}` } });
    const again = await coach.db.from('checkin_submissions').select('id').eq('client_id', nehaId);
    expect((again.data as unknown[]).length).toBe(1);
  });
});

describe('another coach', () => {
  it('sees none of this coach\'s enquiries, clients or check-ins', async () => {
    const clients = await other.db.from('coaching_clients').select('id');
    expect(clients.data).toEqual([]);
    const subs = await other.db.from('checkin_submissions').select('id');
    expect(subs.data).toEqual([]);
    const deals = await other.db.from('deals').select('id').eq('id', dealId);
    expect(deals.data).toEqual([]);
  });

  it('cannot send, review or move anything of theirs', async () => {
    const send = await other.fetch(`/api/coaching/clients/${clientId}/checkin`, json({ send: false }));
    expect(send.status).toBe(404);
    const review = await other.fetch(`/api/coaching/checkins/${submissionId}/review`, json({ feedback: 'x' }));
    expect(review.status).toBe(404);
    const make = await other.fetch('/api/coaching/clients', json({ contactId, packageName: 'Steal', startDate: '2026-12-01', lengthWeeks: 4, checkinWeekday: 0, checkinTime: '09:00' }));
    expect([400, 404]).toContain(make.status);
  });

  it('keeps signed-out visitors out of the coach pages and API', async () => {
    expect((await anonymous(`/api/coaching/clients/${clientId}/checkin`, json({ send: false }))).status).toBe(401);
    expect([302, 303, 307, 308]).toContain((await anonymous('/enquiries')).status);
  });
});
