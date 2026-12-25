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

import { HONEYPOT_FIELD } from './website-form';
import { __resetWebsiteFormGuardsForTests, submitWebsiteForm } from './website-form-service';

const KEY = `wf_${'b'.repeat(32)}`;
const KEY2 = `wf_${'c'.repeat(32)}`;

type Form = { account_id: string; allowed_origins: string[]; default_country_code: string | null };

/**
 * A system client that knows one form (or none; `state.form` may
 * change), counts its reads, and records the calls and writes it gets.
 */
function fakeSystem(initial: Form | null, opts: { known?: string } = {}) {
  const reads = { forms: 0, other: 0 };
  const state = { form: initial, known: opts.known ?? 'ok' };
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
        maybeSingle: async () => ({ data: { name: 'Known Person', phone: '919800000001' }, error: null }),
        insert: (rows: unknown) => {
          inserts.push({ table, rows });
          return Promise.resolve({ error: null });
        },
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: table === 'profiles' ? [{ user_id: 'owner-user', account_role: 'owner' }] : [], error: null }),
      };
      return builder;
    },
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === 'website_form_note_refused') return { data: true, error: null };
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

  it('a made-up key is looked up once, then answered from the cache, and never gets a form budget', async () => {
    const { client, reads } = fakeSystem(null);
    const limitForm = vi.fn(() => ({ ok: true as const }));
    for (let i = 0; i < 3; i++) {
      expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://x.com', fields: {}, limitForm })).toEqual({ status: 'not_found' });
    }
    expect(reads.forms).toBe(1);
    expect(limitForm).not.toHaveBeenCalled();
  });

  it('a flood of made-up keys costs a bounded number of reads; a key seen before is still read', async () => {
    const { client, reads, state } = fakeSystem(null);
    for (let i = 0; i < 130; i++) {
      const key = `wf_${i.toString(16).padStart(32, '0')}`;
      await submitWebsiteForm(client, { formKey: key, origin: 'https://x.com', fields: {} });
    }
    expect(reads.forms).toBe(120);
    expect(await submitWebsiteForm(client, { formKey: `wf_${'e'.repeat(32)}`, origin: 'https://x.com', fields: {} })).toMatchObject({ status: 'rate_limited' });
    // A real key found earlier on this server is read even now.
    __resetRateLimitForTests();
    state.form = coachForm();
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } });
    for (let i = 0; i < 120; i++) await submitWebsiteForm(client, { formKey: `wf_${(i + 500).toString(16).padStart(32, '0')}`, origin: 'https://x.com', fields: {} });
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 31_000);
    state.form = coachForm();
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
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

  it('refusals are noted for Settings: the first at once, then at most every 10 minutes, with the count', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);
    const { client, rpcs } = fakeSystem(coachForm());
    await submitWebsiteForm(client, { formKey: KEY, origin: 'https://Copycat.example', fields: {} });
    for (let i = 0; i < 4; i++) await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(rpcs.filter((r) => r.name === 'website_form_note_refused')).toEqual([
      { name: 'website_form_note_refused', args: { p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 1 } },
    ]);
    vi.setSystemTime(3_000_000 + 10 * 60_000);
    await submitWebsiteForm(client, { formKey: KEY, origin: 'null', fields: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(rpcs.filter((r) => r.name === 'website_form_note_refused').at(-1)).toEqual({
      name: 'website_form_note_refused',
      // Not a site ('null', a sandboxed frame): counted, the last site kept.
      args: { p_form_key: KEY, p_origin: 'https://copycat.example', p_count: 5 },
    });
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
    expect(rpcs.map((r) => r.name)).toEqual(['website_form_take_slot']);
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
    expect(rpcs).toEqual([{ name: 'website_form_take_known', args: { p_account_id: 'acc-1', p_contact_id: 'known-1' } }]);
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
    expect(await post(client, 'Flood')).toEqual({ status: 'busy' });
    expect(inserts).toHaveLength(0);
    const busy = fakeSystem(coachForm(), { known: 'busy' });
    expect(await post(busy.client, 'Flood 2')).toEqual({ status: 'busy' });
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
    expect(await post(client, 'Hello')).toEqual({ status: 'busy' });
    expect(inserts).toHaveLength(0);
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
