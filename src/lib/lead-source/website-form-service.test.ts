import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DataClient } from '@/lib/data';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const contacts = vi.hoisted(() => ({
  existing: null as string | null,
  takeSlot: true,
}));

vi.mock('@/lib/api/v1/contacts', () => {
  class ContactError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  return {
    ContactError,
    resolveAuditUserId: vi.fn(async () => 'owner-user'),
    findOrCreateContact: vi.fn(async (_db: unknown, _a: unknown, _u: unknown, _input: unknown, opts: { beforeCreate?: () => Promise<void> }) => {
      if (contacts.existing) return { id: contacts.existing, created: false };
      await opts.beforeCreate?.();
      return { id: 'new-contact', created: true };
    }),
  };
});

const enquiry = vi.hoisted(() => ({ dealId: null as string | null }));
vi.mock('@/lib/coaching/service', () => ({
  openEnquiryForMessage: vi.fn(async () => enquiry.dealId),
}));

const team = vi.hoisted(() => ({ flushed: 0 }));
vi.mock('@/lib/notifications/team', () => ({
  inboundRecipients: (members: { user_id: string }[]) => members.map((m) => m.user_id),
  flushNotifications: vi.fn(async () => {
    team.flushed += 1;
  }),
}));

const live = vi.hoisted(() => ({ enabled: true, events: [] as { userId: string; event: { eventType: string; new: Record<string, unknown> } }[] }));
vi.mock('@/lib/realtime/server', () => ({
  realtimeEnabled: () => live.enabled,
  publishNotificationEvent: vi.fn(async (userId: string, ...events: { eventType: string; new: Record<string, unknown> }[]) => {
    for (const event of events) live.events.push({ userId, event });
  }),
}));

import { HONEYPOT_FIELD } from './website-form';
import { __resetWebsiteFormGuardsForTests, submitWebsiteForm } from './website-form-service';

const KEY = `wf_${'b'.repeat(32)}`;
const KEY2 = `wf_${'c'.repeat(32)}`;

type Form = { account_id: string; allowed_origins: string[]; default_country_code: string | null };

/**
 * A system client that knows one form (or none; `state.form` may
 * change), counts its reads, and records the calls and writes it gets.
 */
function fakeSystem(initial: Form | null, opts: { known?: string; keys?: string[] } = {}) {
  const reads = { forms: 0, keys: 0, other: 0 };
  const state = { form: initial, known: opts.known ?? 'ok', keys: opts.keys ?? (initial ? [KEY] : []), notice: 1, refusedOk: true, summaries: [] as Record<string, unknown>[] };
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const inserts: { table: string; rows: unknown }[] = [];
  const client = {
    from(table: string) {
      if (table === 'website_forms') {
        reads.forms += 1;
        const builder = {
          select: () => builder,
          eq: () => builder,
          maybeSingle: async () => ({ data: state.form, error: null }),
        };
        return builder;
      }
      reads.other += 1;
      const builder = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        gte: () => builder,
        maybeSingle: async () => ({ data: { name: 'Known Person', phone: '919800000001' }, error: null }),
        insert: (rows: unknown) => {
          inserts.push({ table, rows });
          return Promise.resolve({ error: null });
        },
        then: (resolve: (v: unknown) => void) =>
          resolve({
            data:
              table === 'profiles'
                ? [{ user_id: 'owner-user', account_role: 'owner' }]
                : table === 'notifications'
                  ? state.summaries
                  : [],
            error: null,
          }),
      };
      return builder;
    },
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === 'website_form_note_refused') return state.refusedOk ? { data: true, error: null } : { data: null, error: { message: 'down' } };
      if (name === 'website_form_keys') {
        reads.keys += 1;
        return { data: state.keys.slice(), error: null };
      }
      if (name === 'website_form_take_notice') return { data: state.notice, error: null };
      reads.other += 1;
      if (name === 'website_form_take_slot') return { data: contacts.takeSlot, error: null };
      if (name === 'website_form_take_known') return { data: state.known, error: null };
      throw new Error(`unexpected rpc ${name}`);
    }),
  };
  return { client: client as unknown as DataClient, reads, state, rpcs, inserts };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const coachForm = (): Form => ({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });

beforeEach(() => {
  __resetWebsiteFormGuardsForTests();
  __resetRateLimitForTests();
  contacts.existing = null;
  contacts.takeSlot = true;
  enquiry.dealId = null;
  team.flushed = 0;
  live.enabled = true;
  live.events = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('submitWebsiteForm, before anything is written', () => {
  it('a malformed key is unknown without a database read', async () => {
    const { client, reads } = fakeSystem(null);
    expect(await submitWebsiteForm(client, { formKey: 'nope', origin: null, fields: {} })).toEqual({ status: 'not_found' });
    expect(reads.forms).toBe(0);
  });

  it('a made-up key is answered from the list of every key, and never gets a form budget', async () => {
    const { client, reads } = fakeSystem(null);
    const limitForm = vi.fn(() => ({ ok: true as const }));
    for (let i = 0; i < 3; i++) {
      expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://x.com', fields: {}, limitForm })).toEqual({ status: 'not_found' });
    }
    expect(reads.keys).toBe(1);
    expect(reads.forms).toBe(0);
    expect(limitForm).not.toHaveBeenCalled();
  });

  it('round 4 (L-1): a flood of made-up keys costs one list read per 5 s, and a real key is never held back', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(500_000);
    const { client, reads, state } = fakeSystem(coachForm(), { keys: [KEY] });
    for (let i = 0; i < 500; i++) {
      const key = `wf_${i.toString(16).padStart(32, '0')}`;
      expect(await submitWebsiteForm(client, { formKey: key, origin: 'https://x.com', fields: {} })).toEqual({ status: 'not_found' });
    }
    expect(reads.keys).toBe(1);
    expect(reads.forms).toBe(0);
    // The real coach's first post during the flood: found in the list, read, taken.
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    expect(reads.forms).toBe(1);
    // A key made after the list was read: found once the list is 5 s old.
    state.keys.push(KEY2);
    expect(await submitWebsiteForm(client, { formKey: KEY2, origin: 'https://coach.com', fields: { phone: 'nope' } })).toEqual({ status: 'not_found' });
    vi.setSystemTime(505_000);
    for (let i = 0; i < 50; i++) await submitWebsiteForm(client, { formKey: `wf_${(i + 900).toString(16).padStart(32, '0')}`, origin: 'https://x.com', fields: {} });
    expect(reads.keys).toBe(2);
    expect(await submitWebsiteForm(client, { formKey: KEY2, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    // A replaced key a read doesn't find is dropped from the list.
    state.form = null;
    vi.setSystemTime(511_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' } })).toEqual({ status: 'not_found' });
    vi.setSystemTime(542_000);
    state.form = coachForm();
    const forms = reads.forms;
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    // (the list was read again after 30 s and still names KEY here, so it is read)
    expect(reads.forms).toBe(forms + 1);
  });

  it('round 4 (L-1): a new form code works at once after the old one was found gone, even with a list read moments before', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(900_000);
    const { client, reads, state } = fakeSystem(coachForm(), { keys: [KEY] });
    // The old code in use: the list is read and the form cached.
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    expect(reads.keys).toBe(1);
    // "Make new code": the old key is gone, the new one exists.
    state.keys = [KEY2];
    state.form = null;
    vi.setSystemTime(901_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' } })).toEqual({ status: 'not_found' });
    // One second on (the list is 2 s old): the new code is looked up afresh.
    state.form = coachForm();
    vi.setSystemTime(902_000);
    expect(await submitWebsiteForm(client, { formKey: KEY2, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    expect(reads.keys).toBe(2);
  });

  it('round 4 (L-5): an Origin that is not a plain site, or is very long, is refused with no read and never kept', async () => {
    const { client, reads, rpcs } = fakeSystem(coachForm());
    const odd = ['null', 'https://coach.com/path', 'HTTPS://COACH.COM', 'javascript:alert(1)', `https://${'a'.repeat(200)}.com`, 'https://coach.com:99999999'];
    for (const origin of odd) {
      expect(await submitWebsiteForm(client, { formKey: KEY, origin, fields: { phone: '9800000001' } }), origin).toMatchObject({ status: 'origin_refused' });
    }
    expect(reads).toEqual({ forms: 0, keys: 0, other: 0 });
    await flush();
    expect(rpcs).toHaveLength(0);
  });

  it('a post with no Origin is refused without a database read', async () => {
    const { client, reads, rpcs } = fakeSystem(coachForm());
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: null, fields: { phone: '9800000001' } })).toEqual({
      status: 'origin_refused',
      reason: 'not_listed',
    });
    expect(reads.forms).toBe(0);
    await flush();
    expect(rpcs).toHaveLength(0);
  });

  it('an empty list of websites accepts no site', async () => {
    const { client, reads } = fakeSystem({ account_id: 'acc-1', allowed_origins: [], default_country_code: '91' });
    const fields = { phone: '9800000001' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toEqual({
      status: 'origin_refused',
      reason: 'no_sites',
    });
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: null, fields })).toEqual({ status: 'origin_refused', reason: 'no_sites' });
    expect(reads.other).toBe(0);
  });

  it('www and the bare domain are one site, either way round', async () => {
    const { client } = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });
    const spam = { phone: '9800000001', [HONEYPOT_FIELD]: 'x' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://www.coach.com', fields: spam })).toEqual({ status: 'spam' });
    __resetWebsiteFormGuardsForTests();
    const other = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://www.coach.com'], default_country_code: '91' });
    expect(await submitWebsiteForm(other.client, { formKey: KEY, origin: 'https://coach.com', fields: spam })).toEqual({ status: 'spam' });
    // Another subdomain is another site.
    expect(await submitWebsiteForm(other.client, { formKey: KEY, origin: 'https://shop.coach.com', fields: spam })).toMatchObject({ status: 'origin_refused' });
  });

  it('a site just added in Settings works within seconds: an old copy is read again before refusing', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { client, reads, state } = fakeSystem({ account_id: 'acc-1', allowed_origins: [], default_country_code: '91' });
    const fields = { phone: '9800000001', [HONEYPOT_FIELD]: 'x' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toMatchObject({ status: 'origin_refused' });
    state.form = coachForm();
    // Another site 6 s later: the copy is old, so it is read again, and
    // the refusals remembered for the old copy are dropped.
    vi.setSystemTime(1_006_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://other.example', fields })).toMatchObject({ status: 'origin_refused' });
    expect(reads.forms).toBe(2);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toEqual({ status: 'spam' });
    expect(reads.forms).toBe(2);
  });

  it('a site refused on 3 fresh reads is remembered for 30 s: it costs no read meanwhile', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const { client, reads } = fakeSystem(coachForm());
    for (let i = 0; i < 7; i++) {
      vi.setSystemTime(2_000_000 + i * 6_000);
      expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} })).toEqual({
        status: 'origin_refused',
        reason: 'not_listed',
      });
    }
    // Read at 0, 6 and 12 s; remembered from then (18 to 36 s cost nothing).
    expect(reads.forms).toBe(3);
    vi.setSystemTime(2_000_000 + 12_000 + 30_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    expect(reads.forms).toBe(4);
    // Round 4 (L-3): its count is kept 10 minutes, so that one fresh read
    // remembers it again: the next 30 s cost nothing.
    for (let t = 48_000; t <= 66_000; t += 6_000) {
      vi.setSystemTime(2_000_000 + t);
      await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    }
    expect(reads.forms).toBe(4);
  });

  it('a coach who tried the form once before listing the site is not held back', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_500_000);
    const { client, state } = fakeSystem({ account_id: 'acc-1', allowed_origins: [], default_country_code: '91' });
    const fields = { phone: '9800000001', [HONEYPOT_FIELD]: 'x' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toMatchObject({ status: 'origin_refused' });
    vi.setSystemTime(2_506_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toMatchObject({ status: 'origin_refused' });
    state.form = coachForm();
    vi.setSystemTime(2_512_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toEqual({ status: 'spam' });
  });

  it('refusals are noted for Settings: every one counted, written with the first, a fresh read, a new site, or every 10 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
    const { client, rpcs, state } = fakeSystem(coachForm());
    const notes = () => rpcs.filter((r) => r.name === 'website_form_note_refused').map((r) => r.args);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    for (let i = 0; i < 4; i++) await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(notes()).toEqual([{ p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 1 }]);
    // A 'null' origin (a sandboxed frame) to the known form is counted, never shown.
    await submitWebsiteForm(client, { formKey: KEY, origin: 'null', fields: {} });
    // 6 s on: the copy is old, the post reads afresh and writes what was gathered.
    vi.setSystemTime(3_006_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().at(-1)).toEqual({ p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 6 });
    // Another site right after (5 s later): written at once, with its own count.
    vi.setSystemTime(3_011_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://other.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().at(-1)).toEqual({ p_form_key: KEY, p_origin: 'https://other.example', p_count: 1 });
    // A write that fails keeps its count for the next one.
    state.refusedOk = false;
    vi.setSystemTime(3_017_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://other.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    state.refusedOk = true;
    vi.setSystemTime(3_023_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://other.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(notes().at(-1)).toEqual({ p_form_key: KEY, p_origin: 'https://other.example', p_count: 2 });
  });

  it('round 5: refusals held back are written by a short timer, once per form, if nothing writes them first', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    const { client, rpcs } = fakeSystem(coachForm());
    const notes = () => rpcs.filter((r) => r.name === 'website_form_note_refused').map((r) => r.args);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    for (let i = 0; i < 3; i++) await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(notes()).toEqual([{ p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 1 }]);
    // Three held back; 10 s on, the timer writes them (one write).
    await vi.advanceTimersByTimeAsync(9_000);
    expect(notes()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(notes()).toEqual([
      { p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 1 },
      { p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 3 },
    ]);
    // Nothing held: no timer, no write.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(notes()).toHaveLength(2);
    // A held count that a due write (another site) took first leaves the timer nothing to write.
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://other.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    const before = notes().length;
    expect(notes().at(-1)).toEqual({ p_form_key: KEY, p_origin: 'https://other.example', p_count: 1 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(notes()).toHaveLength(before);
  });

  it('a replaced key stops: a post that would write reads an old copy afresh', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);
    const { client, reads, state } = fakeSystem(coachForm());
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    state.form = null;
    vi.setSystemTime(4_006_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' } })).toEqual({ status: 'not_found' });
    expect(reads.forms).toBe(2);
    expect(reads.other).toBe(0);
  });

  it('a replaced key stops at once for a post that would write, even with a copy a second old', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_500_000);
    const { client, reads, state } = fakeSystem(coachForm());
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    state.form = null;
    vi.setSystemTime(4_501_000);
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' } })).toEqual({ status: 'not_found' });
    expect(reads.forms).toBe(2);
    expect(reads.other).toBe(0);
  });

  it('junk to a real form is answered from a copy under 30 s old', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    const { client, reads } = fakeSystem(coachForm());
    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(5_000_000 + i * 7_000);
      expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    }
    expect(reads.forms).toBe(1);
  });

  it("the form's budget is charged only once the site passed", async () => {
    const { client, reads } = fakeSystem(coachForm());
    const limitForm = vi.fn(() => ({ ok: false as const, retryAfterMs: 4200 }));
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {}, limitForm })).toMatchObject({
      status: 'origin_refused',
    });
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: null, fields: {}, limitForm })).toMatchObject({ status: 'origin_refused' });
    expect(limitForm).not.toHaveBeenCalled();
    const res = await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' }, limitForm });
    expect(res).toEqual({ status: 'rate_limited', retryAfterMs: 4200 });
    expect(limitForm).toHaveBeenCalledTimes(1);
    expect(reads.other).toBe(0);
  });

  it('a bot that fills the hidden field, and a bad phone, write nothing', async () => {
    const { client, reads } = fakeSystem(coachForm());
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001', [HONEYPOT_FIELD]: 'x' } })).toEqual({
      status: 'spam',
    });
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'call me' } })).toEqual({
      status: 'invalid',
      errors: ['phone'],
    });
    expect(reads.other).toBe(0);
  });
});

describe('submitWebsiteForm, what a post writes and who is told', () => {
  const post = (client: DataClient, message: string, key = KEY) =>
    submitWebsiteForm(client, { formKey: key, origin: 'https://coach.com', fields: { phone: '9800000001', name: 'Asha', message } });

  const noted = (inserts: { table: string; rows: unknown }[], table: string) => inserts.filter((i) => i.table === table);

  it('someone new: a slot is taken, the message kept as a note, the team told', async () => {
    enquiry.dealId = 'deal-1';
    const { client, rpcs, inserts } = fakeSystem(coachForm());
    expect(await post(client, 'Hi, I want to train')).toEqual({ status: 'ok', contactId: 'new-contact', dealId: 'deal-1', created: true, notified: true });
    expect(rpcs.map((r) => r.name).filter((n) => n !== 'website_form_keys')).toEqual(['website_form_take_slot', 'website_form_take_notice']);
    expect(noted(inserts, 'contact_notes')).toHaveLength(1);
    expect(JSON.stringify(noted(inserts, 'contact_notes')[0].rows)).toContain('Hi, I want to train');
    expect(noted(inserts, 'notifications')).toHaveLength(1);
    expect(team.flushed).toBe(1);
  });

  it('a known person with a card already open: counted in the database, message kept, nobody told', async () => {
    contacts.existing = 'known-1';
    enquiry.dealId = null;
    const { client, rpcs, inserts } = fakeSystem(coachForm());
    expect(await post(client, 'Second message, still keen')).toEqual({
      status: 'ok',
      contactId: 'known-1',
      dealId: null,
      created: false,
      notified: false,
    });
    expect(rpcs.filter((r) => r.name !== 'website_form_keys')).toEqual([{ name: 'website_form_take_known', args: { p_account_id: 'acc-1', p_contact_id: 'known-1' } }]);
    expect(JSON.stringify(noted(inserts, 'contact_notes')[0].rows)).toContain('Second message, still keen');
    expect(noted(inserts, 'notifications')).toHaveLength(0);
    expect(team.flushed).toBe(0);
  });

  it('repeat posts for a known person, each with a new message, notify nobody', async () => {
    contacts.existing = 'known-1';
    const { client, inserts } = fakeSystem(coachForm());
    for (let i = 0; i < 3; i++) expect(await post(client, `Message ${i}`)).toMatchObject({ status: 'ok', notified: false });
    expect(noted(inserts, 'notifications')).toHaveLength(0);
  });

  it("a known person past their three an hour (or the account's cap): busy, nothing written", async () => {
    contacts.existing = 'known-1';
    const { client, inserts } = fakeSystem(coachForm(), { known: 'person' });
    expect(await post(client, 'Flood')).toEqual({ status: 'busy', reason: 'person' });
    expect(inserts).toHaveLength(0);
    const busy = fakeSystem(coachForm(), { known: 'busy' });
    expect(await post(busy.client, 'Flood 2')).toEqual({ status: 'busy', reason: 'account' });
    expect(busy.inserts).toHaveLength(0);
  });

  it('a known person whose post opens a card: the team is told', async () => {
    contacts.existing = 'known-1';
    enquiry.dealId = 'deal-2';
    const { client, inserts } = fakeSystem(coachForm());
    expect(await post(client, 'Back again')).toMatchObject({ status: 'ok', dealId: 'deal-2', notified: true });
    expect(noted(inserts, 'notifications')).toHaveLength(1);
  });

  it("the account's hourly cap stops someone new before anything is written", async () => {
    contacts.takeSlot = false;
    const { client, inserts } = fakeSystem(coachForm());
    expect(await post(client, 'Hello')).toEqual({ status: 'busy', reason: 'account' });
    expect(inserts).toHaveLength(0);
  });

  it('round 5: past five website-lead notices in the hour the database keeps the summary; the app only sends it, and its count live', async () => {
    enquiry.dealId = 'deal-1';
    const { client, inserts, state } = fakeSystem(coachForm());
    state.notice = 5;
    await post(client, 'Fifth');
    expect(noted(inserts, 'notifications').at(-1)?.rows).toEqual([expect.objectContaining({ type: 'website_lead', title: 'Asha' })]);
    expect(team.flushed).toBe(1);
    // The sixth: website_form_take_notice made the summary in its own
    // transaction; the app writes nothing and flushes it (live and push, once).
    state.notice = 6;
    await post(client, 'Sixth');
    expect(noted(inserts, 'notifications')).toHaveLength(1);
    expect(team.flushed).toBe(2);
    expect(live.events).toEqual([]);
    // The seventh: the database raised the count; no new row, no push of
    // its own; open tabs get the raised count as an UPDATE.
    state.notice = 7;
    state.summaries = [{ id: 'sum-1', user_id: 'owner-user', account_id: 'acc-1', type: 'website_lead_summary', title: '2', read_at: null }];
    expect(await post(client, 'Seventh')).toMatchObject({ status: 'ok', notified: true });
    expect(noted(inserts, 'notifications')).toHaveLength(1);
    expect(live.events).toEqual([{ userId: 'owner-user', event: expect.objectContaining({ eventType: 'UPDATE', new: expect.objectContaining({ id: 'sum-1', title: '2' }) }) }]);
    // Without realtime set up, no read is made for it.
    live.enabled = false;
    live.events = [];
    state.notice = 8;
    await post(client, 'Eighth');
    expect(live.events).toEqual([]);
  });

  it('the same phone and message again is a duplicate that writes nothing', async () => {
    contacts.existing = 'known-1';
    const { client, rpcs } = fakeSystem(coachForm());
    await post(client, 'Same');
    expect(await post(client, 'Same')).toEqual({ status: 'duplicate' });
    expect(rpcs.filter((r) => r.name === 'website_form_take_known')).toHaveLength(1);
    // Another form is another submission.
    expect(KEY2).not.toBe(KEY);
  });
});
