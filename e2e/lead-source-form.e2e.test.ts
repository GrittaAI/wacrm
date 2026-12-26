// The website form endpoint (lead source part 5, rounds 2 and 3)
// against the production build, from Node: the form is off until a site
// is listed, and the refused site is noted for Settings; a new person
// becomes a Website contact and Opportunity card, with the page kept
// without its query, a marked note, an owner notification and "Website
// form" as who made the card; the same post again writes nothing; www
// and the bare domain are one site; a known person's contact is left as
// it is, each message is kept as a note, only the post that opens a
// card tells the team, and a fourth post in the hour is refused; a
// chunked body is held to 16 KB; a made-up X-Real-IP doesn't get a fresh
// per-visitor budget; the hourly cap on new contacts answers "try
// later" and adds no one. Round 4: the form's note is logged as the
// website form's, a new person has used one of their three posts, and a
// 429 says why (reason "person" or "busy").
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';

import { anonymous, createCoach, pgClient, type Coach } from './session';

const SITE = 'https://coach-site.example';
const sql = pgClient();
let coach: Coach;
let key = '';
let n = 0;

/** A form post from a visitor with their own address (the hosting appends it to X-Forwarded-For). */
function post(fields: Record<string, string>, opts: { origin?: string | null; ip?: string; realIp?: string } = {}) {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    'x-forwarded-for': opts.ip ?? `192.0.2.${(n += 1)}`,
  };
  if (opts.origin !== null) headers.origin = opts.origin ?? SITE;
  if (opts.realIp) headers['x-real-ip'] = opts.realIp;
  return anonymous(`/api/forms/${key}`, { method: 'POST', headers, body: new URLSearchParams(fields).toString() });
}

async function contact(phone: string) {
  const r = await sql.query(
    `SELECT id, name, email, lead_source, lead_source_detail FROM contacts WHERE account_id = $1 AND phone = $2`,
    [coach.accountId, phone],
  );
  return r.rows[0] as { id: string; name: string; email: string | null; lead_source: string; lead_source_detail: Record<string, unknown> } | undefined;
}

async function cards(contactId: string) {
  const r = await sql.query(
    `SELECT d.id, d.lead_source, d.lead_source_detail, d.notes FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
      WHERE d.contact_id = $1 AND p.is_enquiries ORDER BY d.created_at`,
    [contactId],
  );
  return r.rows as { id: string; lead_source: string; lead_source_detail: Record<string, unknown>; notes: string | null }[];
}

beforeAll(async () => {
  await sql.connect();
  coach = await createCoach('Form Coach');
  const { data, error } = await coach.db.rpc('website_form_settings', { p_account_id: coach.accountId });
  if (error) throw new Error(error.message);
  key = ((Array.isArray(data) ? data[0] : data) as { form_key: string }).form_key;
  expect(key).toMatch(/^wf_[0-9a-f]{32}$/);
});

afterAll(async () => {
  await sql.end();
});

describe('website form endpoint', () => {
  it('is off until a website is listed; the refused site is noted for Settings', async () => {
    // Another site than SITE: a refused (form, site) pair is remembered
    // for 30 seconds, and SITE is about to be added.
    const fromSite = await post({ name: 'Early', phone: '+919811700001' }, { origin: 'https://early-site.example' });
    expect(fromSite.status).toBe(403);
    expect(fromSite.headers.get('access-control-allow-origin')).toBeNull();
    expect(await fromSite.json()).toEqual({ error: 'This form has no websites added yet' });
    const noOrigin = await post({ name: 'Early', phone: '+919811700001' }, { origin: null });
    expect(noOrigin.status).toBe(403);
    expect(await contact('919811700001')).toBeUndefined();
    // Written in the background, at most every 10 minutes per form.
    let noted: { refused_origin: string | null; refused_count: number } | undefined;
    for (let i = 0; i < 40 && !noted?.refused_origin; i++) {
      noted = (await sql.query(`SELECT refused_origin, refused_count FROM website_forms WHERE account_id = $1`, [coach.accountId])).rows[0];
      if (!noted?.refused_origin) await new Promise((r) => setTimeout(r, 250));
    }
    expect(noted).toEqual({ refused_origin: 'https://early-site.example', refused_count: 1 });
    const { data: shown } = await coach.db.rpc('website_form_settings', { p_account_id: coach.accountId });
    expect((Array.isArray(shown) ? shown[0] : shown)).toMatchObject({ refused_origin: 'https://early-site.example', refused_count: 1 });

    const { error } = await coach.db.rpc('update_website_form', {
      p_account_id: coach.accountId,
      p_allowed_origins: [SITE],
      p_default_country_code: '91',
    });
    expect(error).toBeNull();
    // The endpoint reads the form again once its copy is 5 seconds old.
    await new Promise((r) => setTimeout(r, 5_200));
  });

  it('a new person: Website contact and card, the page without its query, a marked note, the owner told, "Website form" on the card', async () => {
    const res = await post({
      name: 'Asha Rao',
      phone: '98117 00002',
      email: 'asha@example.com',
      message: 'Do you coach online?',
      page_url: `${SITE}/join?utm_source=ig&session=abc123&email=asha%40example.com#top`,
      utm_source: 'ig',
    });
    expect(res.status).toBe(200);
    const c = (await contact('919811700002'))!;
    expect(c).toMatchObject({ name: 'Asha Rao', email: 'asha@example.com', lead_source: 'website' });
    expect(c.lead_source_detail).toEqual({ page_url: `${SITE}/join?utm_source=ig`, utm_source: 'ig' });
    const [card] = await cards(c.id);
    expect(card).toMatchObject({ lead_source: 'website' });
    const notes = (await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1`, [c.id])).rows.map((r) => r.note_text);
    expect(notes).toEqual(['From the website form:\nDo you coach online?']);
    const told = (await sql.query(`SELECT user_id, title, body FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [c.id])).rows;
    expect(told).toEqual([{ user_id: coach.id, title: 'Asha Rao', body: 'Do you coach online?' }]);
    const made = (
      await sql.query(`SELECT actor_kind, actor_label FROM audit_log WHERE record_table = 'deals' AND record_id = $1 AND action = 'create'`, [card.id])
    ).rows;
    expect(made).toEqual([{ actor_kind: 'website_form', actor_label: 'Website form' }]);

    // Round 4 (M2): the note is in the activity log as the website form's.
    const noteLog = (
      await sql.query(
        `SELECT a.actor_kind, a.actor_label FROM audit_log a JOIN contact_notes n ON a.record_table = 'contact_notes' AND a.record_id = n.id::text
          WHERE n.contact_id = $1 AND a.action = 'create'`,
        [c.id],
      )
    ).rows;
    expect(noteLog).toEqual([{ actor_kind: 'website_form', actor_label: 'Website form' }]);
    // Round 4 (L-2): adding them used the first of their three posts this hour.
    const posts = (await sql.query(`SELECT post_count FROM website_form_contact_posts WHERE contact_id = $1`, [c.id])).rows;
    expect(posts).toEqual([{ post_count: 1 }]);

    // The same post again (a double click): a success that writes nothing.
    const again = await post({ name: 'Asha Rao', phone: '98117 00002', message: 'Do you coach online?' });
    expect(again.status).toBe(200);
    expect((await sql.query(`SELECT count(*)::int AS n FROM contact_notes WHERE contact_id = $1`, [c.id])).rows[0].n).toBe(1);
    expect(await cards(c.id)).toHaveLength(1);

    // Two more messages are fine; a fourth post from this new number in
    // the hour is refused like a known person's (nobody can tell from
    // the form whether a number was already in the CRM).
    for (const msg of ['Also, evenings?', 'And weekends?']) expect((await post({ name: 'Asha Rao', phone: '98117 00002', message: msg })).status).toBe(200);
    const fourth = await post({ name: 'Asha Rao', phone: '98117 00002', message: 'One more' });
    expect(fourth.status).toBe(429);
    expect(await fourth.json()).toMatchObject({ reason: 'person' });
  });

  it('www and the bare domain are one site', async () => {
    const res = await post({ name: 'Www Visitor', phone: '+919811700007' }, { origin: 'https://www.coach-site.example' });
    expect(res.status).toBe(200);
    expect((await contact('919811700007'))?.lead_source).toBe('website');
    const other = await post({ name: 'Shop', phone: '+919811700008' }, { origin: 'https://shop.coach-site.example' });
    expect(other.status).toBe(403);
  });

  it('a known person is left as they are; each message is a note; only a new card tells the team; four an hour is too many', async () => {
    await sql.query(
      `INSERT INTO contacts (user_id, account_id, phone, name, lead_source) VALUES ($1, $2, '919811700003', 'Karan Known', 'whatsapp')`,
      [coach.id, coach.accountId],
    );
    const res = await post({ name: 'Someone Else', phone: '+91 98117 00003', email: 'not-karan@example.com', message: 'Price?' });
    expect(res.status).toBe(200);
    const c = (await contact('919811700003'))!;
    expect(c).toMatchObject({ name: 'Karan Known', email: null, lead_source: 'whatsapp' });
    const notesOf = async () =>
      (await sql.query(`SELECT note_text FROM contact_notes WHERE contact_id = $1 ORDER BY created_at, id`, [c.id])).rows.map((r) => r.note_text);
    expect(await notesOf()).toEqual(['From the website form:\nPrice?']);
    const [card] = await cards(c.id);
    expect(card).toMatchObject({ lead_source: 'website', notes: null });
    const toldOf = async () => (await sql.query(`SELECT title FROM notifications WHERE contact_id = $1 AND type = 'website_lead'`, [c.id])).rows;
    expect(await toldOf()).toEqual([{ title: 'Karan Known' }]);

    // Their card is open now: more posts keep the message, open nothing
    // and tell nobody (anyone can type anyone's number).
    for (const msg of ['Still keen', 'Any slots on Monday?']) {
      const r = await post({ name: 'Someone Else', phone: '+91 98117 00003', message: msg });
      expect(r.status).toBe(200);
    }
    expect(await notesOf()).toEqual(['From the website form:\nPrice?', 'From the website form:\nStill keen', 'From the website form:\nAny slots on Monday?']);
    expect(await cards(c.id)).toHaveLength(1);
    expect(await toldOf()).toHaveLength(1);
    // A fourth in the hour: "try later", nothing written.
    const fourth = await post({ name: 'Someone Else', phone: '+91 98117 00003', message: 'Flood' });
    expect(fourth.status).toBe(429);
    // Round 4 (L2): the answer says their messages are in, never "new lead".
    const said = (await fourth.json()) as { error: string; reason: string };
    expect(said.reason).toBe('person');
    expect(said.error.toLowerCase()).not.toContain('lead');
    expect(await notesOf()).toHaveLength(3);
  });

  it('holds a chunked body (no Content-Length) to 16 KB', async () => {
    const big = new URLSearchParams({ name: 'Chunky', phone: '+919811700004', message: 'y'.repeat(200_000) }).toString();
    const res = await anonymous(`/api/forms/${key}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, 'x-forwarded-for': '192.0.2.200' },
      body: Readable.toWeb(Readable.from([Buffer.from(big)])) as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(await contact('919811700004')).toBeUndefined();
  });

  it('a made-up X-Real-IP gets no fresh per-visitor budget', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await post({ phone: 'x' }, { ip: '198.51.100.77', realIp: `203.0.113.${i}` });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400));
    expect(statuses[10]).toBe(429);
  });

  it('past the hourly cap on new contacts: "try later", and no one is added', async () => {
    await sql.query(`UPDATE website_forms SET hourly_cap = 1, hour_count = 1, hour_started_at = now() WHERE account_id = $1`, [coach.accountId]);
    const res = await post({ name: 'Over Cap', phone: '+919811700005' });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('600');
    expect(await res.json()).toMatchObject({ reason: 'busy' });
    expect(await contact('919811700005')).toBeUndefined();
    await sql.query(`UPDATE website_forms SET hour_started_at = now() - interval '2 hours' WHERE account_id = $1`, [coach.accountId]);
    const next = await post({ name: 'Next Hour', phone: '+919811700006' });
    expect(next.status).toBe(200);
    expect((await contact('919811700006'))?.lead_source).toBe('website');
  });
});
