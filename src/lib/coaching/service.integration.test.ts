/**
 * The coaching service on real Postgres with every migration applied
 * (CI: the `aws` job; locally PGHOST/... or DATA_TEST_DATABASE_URL).
 * Skipped when no database is configured.
 *
 * Walks one lead from first message to paying client: the enquiry card,
 * the coach's reply, Make client, a check-in link filled in without a
 * login, the coach's review, the scheduled sends and reminder, and the
 * client's WhatsApp photos filed in the food diary or with progress.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  connectTestDb,
  databaseConfigured,
} from '@/server/data/pg-executor.test-helper';
import {
  advanceEnquiryOnReply,
  CoachingError,
  ensureEnquiriesBoard,
  enquiryStages,
  fileClientPhoto,
  makeClient,
  moveFoodEntry,
  openEnquiryForFirstMessage,
  reviewCheckin,
  runCoachingCron,
  sendCheckinNow,
  type Messenger,
} from './service';
import { hashCheckinToken } from './token';
import { loadCheckin, publicView, saveCheckin } from './public-checkin';

const OWNER = 'aaaaaaaa-0000-4000-8000-00000000c0a1';
const OTHER = 'bbbbbbbb-0000-4000-8000-00000000c0b2';

type Db = Awaited<ReturnType<typeof connectTestDb>>;

function fakeMessenger() {
  const sent: { contactId: string; text: string }[] = [];
  const messenger: Messenger = {
    async sendText(input) {
      sent.push({ contactId: input.contactId, text: input.text });
      return { ok: true };
    },
  };
  return { sent, messenger };
}

describe.skipIf(!databaseConfigured())('coaching service on Postgres', () => {
  let db: Db;
  let accountId: string;
  let otherAccountId: string;
  let leadId: string;
  let leadConversationId: string;
  let veteranId: string;
  let veteranConversationId: string;
  let boardId: string;
  let dealId: string;
  let clientId: string;
  const q = (sql: string, values: unknown[] = []) => db.client.query(sql, values);

  async function contactWithChat(user: string, account: string, phone: string, name: string) {
    const contact = (
      await q(
        `INSERT INTO contacts (user_id, account_id, phone, name) VALUES ($1, $2, $3, $4) RETURNING id`,
        [user, account, phone, name]
      )
    ).rows[0].id as string;
    const conversation = (
      await q(
        `INSERT INTO conversations (user_id, account_id, contact_id, status)
         VALUES ($1, $2, $3, 'open') RETURNING id`,
        [user, account, contact]
      )
    ).rows[0].id as string;
    return { contact, conversation };
  }

  beforeAll(async () => {
    db = await connectTestDb();
    await q(
      `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
         ($1, 'coach-owner@example.test', '{"full_name":"Asha Coach"}'),
         ($2, 'other-owner@example.test', '{"full_name":"Other"}')`,
      [OWNER, OTHER]
    );
    accountId = (await q('SELECT id FROM accounts WHERE owner_user_id = $1', [OWNER])).rows[0].id;
    otherAccountId = (await q('SELECT id FROM accounts WHERE owner_user_id = $1', [OTHER])).rows[0].id;
    ({ contact: leadId, conversation: leadConversationId } = await contactWithChat(
      OWNER, accountId, '+919800000001', 'Priya Sharma'
    ));
    ({ contact: veteranId, conversation: veteranConversationId } = await contactWithChat(
      OWNER, accountId, '+919800000002', 'Ravi Kumar'
    ));
  });

  afterAll(async () => {
    await db?.close();
  });

  it('opens one enquiry for a first message, and moves it to Replied when the coach answers', async () => {
    boardId = await ensureEnquiriesBoard(db.tenant(OWNER), accountId);
    expect(await ensureEnquiriesBoard(db.tenant(OWNER), accountId)).toBe(boardId);
    const stages = await enquiryStages(db.system(), boardId);
    expect([...stages.keys()]).toEqual(['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost']);

    const system = db.system();
    dealId = (await openEnquiryForFirstMessage(system, {
      accountId,
      contactId: leadId,
      conversationId: leadConversationId,
    }))!;
    expect(dealId).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await openEnquiryForFirstMessage(system, { accountId, contactId: leadId, conversationId: leadConversationId })
    ).toBeNull();
    // Someone else's contact never gets a card on this board.
    expect(
      await openEnquiryForFirstMessage(system, { accountId: otherAccountId, contactId: leadId, conversationId: null })
    ).toBeNull();

    expect(await advanceEnquiryOnReply(system, { accountId, contactId: leadId })).toBe(true);
    // Only a card still in New moves.
    expect(await advanceEnquiryOnReply(system, { accountId, contactId: leadId })).toBe(false);
    const { rows } = await q('SELECT stage_id, title FROM deals WHERE id = $1', [dealId]);
    expect(rows[0].stage_id).toBe(stages.get('replied'));
    expect(rows[0].title).toBe('Priya Sharma');
  });

  it('makes the lead a client, closes the enquiry as won and sends the welcome', async () => {
    const { sent, messenger } = fakeMessenger();
    const today = new Date().toISOString().slice(0, 10);
    const result = await makeClient(
      { db: db.tenant(OWNER), system: db.system(), messenger },
      { accountId, userId: OWNER },
      {
        contactId: leadId,
        dealId,
        packageName: '12-week transformation',
        startDate: today,
        lengthWeeks: 12,
        checkinWeekday: 0,
        checkinTime: '09:00',
        goal: 'Lose 6 kg',
        startWeightKg: 78.4,
        goalWeightKg: 72,
        welcomeMessage: 'Hi {first_name}, I am {coach_name}. Check-ins every {day} at {time}.',
        sendWelcome: true,
      }
    );
    clientId = result.clientId;
    expect(result.welcome).toBe('sent');
    expect(sent).toEqual([
      { contactId: leadId, text: 'Hi Priya, I am Asha. Check-ins every Sunday at 9 AM.' },
    ]);

    const { rows: deal } = await q(
      `SELECT d.status, s.stage_key FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id WHERE d.id = $1`,
      [dealId]
    );
    expect(deal[0]).toEqual({ status: 'won', stage_key: 'won' });
    const { rows: client } = await q(
      'SELECT status, end_date::text, form_id, start_weight_kg::text FROM coaching_clients WHERE id = $1',
      [clientId]
    );
    expect(client[0].status).toBe('active');
    expect(client[0].form_id).not.toBeNull();
    expect(client[0].start_weight_kg).toBe('78.40');
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 83);
    expect(client[0].end_date).toBe(end.toISOString().slice(0, 10));

    // The default form holds the nine questions.
    const { rows: form } = await q('SELECT jsonb_array_length(questions) AS n, is_default FROM checkin_forms WHERE id = $1', [client[0].form_id]);
    expect(form[0]).toEqual({ n: 9, is_default: true });

    // A client already: no second record, no new enquiry.
    await expect(
      makeClient(
        { db: db.tenant(OWNER), system: db.system(), messenger },
        { accountId, userId: OWNER },
        {
          contactId: leadId,
          packageName: 'Again',
          startDate: today,
          lengthWeeks: 4,
          checkinWeekday: 1,
          checkinTime: '09:00',
          sendWelcome: false,
        }
      )
    ).rejects.toMatchObject({ code: 'already_client' });
    expect(
      await openEnquiryForFirstMessage(db.system(), { accountId, contactId: leadId, conversationId: null })
    ).toBeNull();
  });

  it('refuses someone else\u2019s contact', async () => {
    const { messenger } = fakeMessenger();
    const err = await makeClient(
      { db: db.tenant(OTHER), system: db.system(), messenger },
      { accountId: otherAccountId, userId: OTHER },
      {
        contactId: veteranId,
        packageName: 'x',
        startDate: '2026-12-01',
        lengthWeeks: 4,
        checkinWeekday: 1,
        checkinTime: '09:00',
        sendWelcome: false,
      }
    ).catch((e) => e);
    expect(err).toBeInstanceOf(CoachingError);
    expect(err.code).toBe('not_found');
  });

  let token: string;
  let submissionId: string;

  it('sends a check-in link that the client fills in without a login', async () => {
    const { sent, messenger } = fakeMessenger();
    const issued = await sendCheckinNow(
      { db: db.tenant(OWNER), messenger, origin: 'https://crm.example.test' },
      { accountId, userId: OWNER },
      clientId
    );
    expect(issued.week).toBe(1);
    expect(issued.sent).toBe(true);
    expect(issued.link).toMatch(/^https:\/\/crm\.example\.test\/c\/[A-Za-z0-9_-]{43}$/);
    expect(sent[0].text).toContain('Hi Priya');
    expect(sent[0].text).toContain(issued.link);
    token = issued.link.split('/c/')[1];
    submissionId = issued.submissionId;

    const anon = db.anon();
    const { data: view } = await anon.rpc('checkin_get', { p_token_hash: hashCheckinToken(token) });
    const v = view as Record<string, unknown>;
    expect(v.client_first_name).toBe('Priya');
    expect(v.coach_name).toBe('Asha Coach');
    expect(v.week_number).toBe(1);
    expect((v.questions as unknown[]).length).toBe(9);
    // A wrong token sees nothing.
    const { data: none } = await anon.rpc('checkin_get', { p_token_hash: hashCheckinToken('x'.repeat(43)) });
    expect(none).toBeNull();

    const { error } = await anon.rpc('checkin_save', {
      p_token_hash: hashCheckinToken(token),
      p_answers: { weight: 77.9, energy: 4 },
      p_photos: [{ slot: 'front', key: `${accountId}/progress-photos/abc.jpg` }],
      p_client_note: 'Felt good',
      p_submit: true,
    });
    expect(error).toBeNull();
    const { rows } = await q(
      'SELECT status, answers, client_note, submitted_at IS NOT NULL AS submitted FROM checkin_submissions WHERE id = $1',
      [submissionId]
    );
    expect(rows[0]).toMatchObject({
      status: 'submitted',
      answers: { weight: 77.9, energy: 4 },
      client_note: 'Felt good',
      submitted: true,
    });

    // Week 1 is in: sending again is refused rather than reopening it.
    await expect(
      sendCheckinNow({ db: db.tenant(OWNER), messenger, origin: 'https://x' }, { accountId, userId: OWNER }, clientId)
    ).rejects.toMatchObject({ code: 'already_submitted' });
  });

  it('marks the check-in reviewed and sends the coach\u2019s feedback', async () => {
    const { sent, messenger } = fakeMessenger();
    const result = await reviewCheckin(
      { db: db.tenant(OWNER), messenger },
      { accountId, userId: OWNER },
      { submissionId, feedback: 'Great week, keep the protein up.', send: true }
    );
    expect(result).toEqual({ sent: 'sent' });
    expect(sent).toEqual([{ contactId: leadId, text: 'Great week, keep the protein up.' }]);
    const { rows } = await q('SELECT status, feedback, reviewed_by_user_id FROM checkin_submissions WHERE id = $1', [submissionId]);
    expect(rows[0]).toEqual({ status: 'reviewed', feedback: 'Great week, keep the protein up.', reviewed_by_user_id: OWNER });
    // The client's link now shows a finished check-in; editing reopens it for review.
    const { data } = await db.anon().rpc('checkin_get', { p_token_hash: hashCheckinToken(token) });
    expect((data as { status: string }).status).toBe('reviewed');
  });

  it('sends this week\u2019s check-in on schedule once, then one evening reminder', async () => {
    // Ravi started on Sunday 1 Nov 2026: week 1 is due Sunday 8 Nov,
    // week 7 on Sunday 20 Dec at 9 AM in India.
    await q(
      `INSERT INTO coaching_clients (account_id, contact_id, status, package_name, start_date, length_weeks,
         end_date, checkin_weekday, checkin_time)
       VALUES ($1, $2, 'active', 'Coaching', '2026-11-01', 12, '2027-01-23', 0, '09:00')`,
      [accountId, veteranId]
    );
    const { sent, messenger } = fakeMessenger();
    const deps = { system: db.system(), messenger, origin: 'https://crm.example.test' };
    const morning = new Date('2026-12-20T03:40:00Z'); // 9:10 AM IST
    expect(await runCoachingCron(deps, morning)).toEqual({ sent: 1, failed: 0, reminded: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/^Hi Ravi, it's check-in time for week 7\./);
    // The next run a few minutes later sends nothing new.
    expect(await runCoachingCron(deps, new Date('2026-12-20T03:45:00Z'))).toEqual({ sent: 0, failed: 0, reminded: 0 });

    const evening = new Date('2026-12-20T13:35:00Z'); // 7:05 PM IST
    expect(await runCoachingCron(deps, evening)).toEqual({ sent: 0, failed: 0, reminded: 1 });
    expect(sent[1].text).toMatch(/^Hi Ravi, a quick reminder/);
    expect(await runCoachingCron(deps, new Date('2026-12-20T13:40:00Z'))).toMatchObject({ reminded: 0 });
  });

  async function inbound(conversationId: string, at: string, caption: string | null) {
    const id = (
      await q(
        `INSERT INTO messages (conversation_id, sender_type, content_type, content_text, media_url, created_at)
         VALUES ($1, 'customer', 'image', $2, $3, $4) RETURNING id`,
        [conversationId, caption, `/api/storage/files/${accountId}/whatsapp-media/${crypto.randomUUID()}.jpg`, at]
      )
    ).rows[0];
    const media = (await q('SELECT media_url FROM messages WHERE id = $1', [id.id])).rows[0].media_url;
    return { id: id.id as string, media: media as string, at: new Date(at) };
  }

  const photo = (contactId: string, conversationId: string, m: { id: string; media: string; at: Date }, caption: string | null) => ({
    accountId,
    contactId,
    conversationId,
    messageId: m.id,
    messageType: 'image',
    mediaUrl: m.media,
    mimeType: 'image/jpeg',
    caption,
    receivedAt: m.at,
  });

  it('files a client\u2019s photo as a meal by the time of day, once', async () => {
    const system = db.system();
    // 1:15 PM IST on a Tuesday.
    const m = await inbound(veteranConversationId, '2026-12-22T07:45:00Z', null);
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, m, null))).toEqual({
      handled: true,
      kind: 'meal',
      meal: 'lunch',
      duplicate: false,
    });
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, m, null))).toMatchObject({
      duplicate: true,
    });
    const caption = await inbound(veteranConversationId, '2026-12-22T08:00:00Z', 'pre workout snack');
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, caption, 'pre workout snack'))).toMatchObject({
      kind: 'meal',
      meal: 'snacks',
    });
    const { rows } = await q(
      'SELECT meal, log_date::text FROM food_log_entries WHERE client_id = (SELECT id FROM coaching_clients WHERE contact_id = $1) ORDER BY taken_at',
      [veteranId]
    );
    expect(rows).toEqual([
      { meal: 'lunch', log_date: '2026-12-22' },
      { meal: 'snacks', log_date: '2026-12-22' },
    ]);
  });

  it('files a "progress" caption, and three quick photos on check-in day, with progress photos', async () => {
    const system = db.system();
    const captioned = await inbound(veteranConversationId, '2026-12-22T09:00:00Z', 'progress pic');
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, captioned, 'progress pic'))).toEqual({
      handled: true,
      kind: 'progress',
      moved: 0,
    });

    // Sunday 27 Dec, 9:30 AM IST: front, side, back with no caption.
    const a = await inbound(veteranConversationId, '2026-12-27T04:00:00Z', null);
    const b = await inbound(veteranConversationId, '2026-12-27T04:00:30Z', null);
    const c = await inbound(veteranConversationId, '2026-12-27T04:01:00Z', null);
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, a, null))).toMatchObject({ kind: 'meal', meal: 'breakfast' });
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, b, null))).toMatchObject({ kind: 'meal' });
    expect(await fileClientPhoto({ system }, photo(veteranId, veteranConversationId, c, null))).toEqual({
      handled: true,
      kind: 'progress',
      moved: 2,
    });
    const { rows: meals } = await q(
      `SELECT count(*)::int AS n FROM food_log_entries WHERE log_date = '2026-12-27'`
    );
    expect(meals[0].n).toBe(0);
    const { rows: media } = await q(
      `SELECT count(*)::int AS n FROM coach_progress_media WHERE message_id = ANY($1::uuid[])`,
      [[a.id, b.id, c.id]]
    );
    expect(media[0].n).toBe(3);
  });

  it('leaves photos from people who are not clients to the older rules', async () => {
    const m = await inbound(leadConversationId, '2026-12-22T07:45:00Z', null);
    // Priya is a client now; an unknown contact is not.
    const { contact, conversation } = await contactWithChat(OWNER, accountId, '+919800000003', 'Stranger');
    const s = await inbound(conversation, '2026-12-22T07:46:00Z', null);
    expect(await fileClientPhoto({ system: db.system() }, photo(contact, conversation, s, null))).toEqual({ handled: false });
    expect(await fileClientPhoto({ system: db.system() }, photo(leadId, leadConversationId, m, null))).toMatchObject({ handled: true });
  });

  it('lets the coach move a meal, or move it to progress photos', async () => {
    const tenant = db.tenant(OWNER);
    const { rows } = await q(
      `SELECT id FROM food_log_entries WHERE client_id = (SELECT id FROM coaching_clients WHERE contact_id = $1) AND meal = 'lunch'`,
      [veteranId]
    );
    const entry = rows[0].id as string;
    await moveFoodEntry(tenant, accountId, entry, { meal: 'dinner' });
    expect((await q('SELECT meal FROM food_log_entries WHERE id = $1', [entry])).rows[0].meal).toBe('dinner');
    await moveFoodEntry(tenant, accountId, entry, { progress: true });
    expect((await q('SELECT count(*)::int AS n FROM food_log_entries WHERE id = $1', [entry])).rows[0].n).toBe(0);
    await expect(moveFoodEntry(db.tenant(OTHER), otherAccountId, entry, { meal: 'lunch' })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('saves a draft, refuses an incomplete submit, and files the weight and photos with progress', async () => {
    const { messenger } = fakeMessenger();
    const veteranClient = (await q('SELECT id FROM coaching_clients WHERE contact_id = $1', [veteranId])).rows[0].id;
    const issued = await sendCheckinNow(
      { db: db.tenant(OWNER), messenger, origin: 'https://crm.example.test' },
      { accountId, userId: OWNER },
      veteranClient,
      { send: false }
    );
    expect(issued.sent).toBe(false);
    const t = issued.link.split('/c/')[1];
    const system = db.system();
    const tz = async () => 'Asia/Kolkata';

    const view = await loadCheckin(system, t);
    expect(view).toMatchObject({ weekNumber: issued.week, status: 'open', clientFirstName: 'Ravi' });
    expect(publicView(view!)).not.toHaveProperty('accountId');
    expect(await loadCheckin(system, 'not-a-token')).toBeNull();

    expect(await saveCheckin(system, t, { answers: { weight: 80.5 }, photos: [] }, tz)).toEqual({ ok: true, status: 'open' });
    const incomplete = await saveCheckin(system, t, { answers: { weight: 80.5 }, photos: [], submit: true }, tz);
    expect(incomplete).toMatchObject({ ok: false, reason: 'invalid' });
    expect((incomplete as { errors: Record<string, string> }).errors.energy).toBe('required');
    // A photo key from another account is refused.
    expect(
      await saveCheckin(system, t, { answers: {}, photos: [{ slot: 'front', key: `${otherAccountId}/progress-photos/x.jpg` }] }, tz)
    ).toMatchObject({ ok: false, errors: { photos: 'invalid' } });

    const answers = {
      weight: 80.2, energy: 7, sleep: 6, hunger: 5, stress: 4, workouts: 3, diet: 'Most of it', wins: 'Hit my steps',
    };
    const front = `${accountId}/progress-photos/${crypto.randomUUID()}.jpg`;
    const side = `${accountId}/progress-photos/${crypto.randomUUID()}.jpg`;
    expect(
      await saveCheckin(system, t, {
        answers,
        photos: [{ slot: 'front', key: front }, { slot: 'side', key: side }],
        note: 'Knee a bit sore',
        submit: true,
      }, tz)
    ).toEqual({ ok: true, status: 'submitted' });
    const { rows: entry } = await q(
      `SELECT e.weight_kg::text AS w, count(m.id)::int AS photos
       FROM coach_progress_entries e JOIN coach_progress_media m ON m.entry_id = e.id AND m.storage_key LIKE '%/progress-photos/%'
       WHERE e.contact_id = $1 GROUP BY e.id`,
      [veteranId]
    );
    // Today's entry already existed from a WhatsApp photo: it keeps its
    // source and gains the weight and the two check-in photos.
    expect(entry).toEqual([{ w: '80.20', photos: 2 }]);

    // Editing after submitting is allowed and doesn't file the photos twice.
    expect(await saveCheckin(system, t, { answers, photos: [{ slot: 'front', key: front }], submit: true }, tz)).toEqual({
      ok: true,
      status: 'submitted',
    });
    const { rows: again } = await q(
      `SELECT count(*)::int AS n FROM coach_progress_media m JOIN coach_progress_entries e ON e.id = m.entry_id
       WHERE e.contact_id = $1 AND m.storage_key LIKE '%/progress-photos/%'`,
      [veteranId]
    );
    expect(again[0].n).toBe(2);
  });
});
