import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DataClient } from '@/lib/data';

import { HONEYPOT_FIELD } from './website-form';
import { __resetWebsiteFormGuardsForTests, submitWebsiteForm } from './website-form-service';

const KEY = `wf_${'b'.repeat(32)}`;

type Form = { account_id: string; allowed_origins: string[]; default_country_code: string | null };

/** A system client that knows one form (or none; `state.form` may change) and counts its reads. */
function fakeSystem(initial: Form | null) {
  const reads = { forms: 0, other: 0 };
  const state = { form: initial };
  const client = {
    from(table: string) {
      if (table !== 'website_forms') {
        reads.other += 1;
        throw new Error(`unexpected table ${table}`);
      }
      reads.forms += 1;
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: state.form, error: null }),
      };
      return builder;
    },
    rpc: vi.fn(async () => {
      reads.other += 1;
      throw new Error('unexpected rpc');
    }),
  };
  return { client: client as unknown as DataClient, reads, state };
}

beforeEach(() => {
  __resetWebsiteFormGuardsForTests();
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

  it('an empty list of websites accepts no site, and no post without an Origin', async () => {
    const { client, reads } = fakeSystem({ account_id: 'acc-1', allowed_origins: [], default_country_code: '91' });
    const fields = { phone: '9800000001' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toEqual({
      status: 'origin_refused',
      reason: 'no_sites',
    });
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: null, fields })).toEqual({ status: 'origin_refused', reason: 'no_sites' });
    expect(reads.other).toBe(0);
  });

  it('a site just added in Settings works at once: a refusal re-reads the form', async () => {
    const { client, reads, state } = fakeSystem({ account_id: 'acc-1', allowed_origins: [], default_country_code: '91' });
    const fields = { phone: '9800000001', [HONEYPOT_FIELD]: 'x' };
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toMatchObject({ status: 'origin_refused' });
    state.form = { account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' };
    // The cached copy still lists no site; the fresh read lets it through
    // (to the honeypot here, so nothing is written).
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields })).toEqual({ status: 'spam' });
    expect(reads.other).toBe(0);
  });

  it('a replaced key stops at once: a post that would write reads the form afresh', async () => {
    const { client, reads, state } = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });
    // Cached by a junk post.
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: 'nope' } })).toMatchObject({ status: 'invalid' });
    state.form = null;
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://coach.com', fields: { phone: '9800000001' } })).toEqual({ status: 'not_found' });
    expect(reads.forms).toBe(2);
    expect(reads.other).toBe(0);
  });

  it('a site not on the list is refused as not listed', async () => {
    const { client } = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });
    expect(await submitWebsiteForm(client, { formKey: KEY, origin: 'https://copycat.example', fields: { phone: '9800000001' } })).toEqual({
      status: 'origin_refused',
      reason: 'not_listed',
    });
  });

  it("the form's budget is asked for a real form and its answer kept", async () => {
    const { client, reads } = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });
    const res = await submitWebsiteForm(client, {
      formKey: KEY,
      origin: 'https://coach.com',
      fields: { phone: '9800000001' },
      limitForm: () => ({ ok: false, retryAfterMs: 4200 }),
    });
    expect(res).toEqual({ status: 'rate_limited', retryAfterMs: 4200 });
    expect(reads.other).toBe(0);
  });

  it('a bot that fills the hidden field, and a bad phone, write nothing', async () => {
    const { client, reads } = fakeSystem({ account_id: 'acc-1', allowed_origins: ['https://coach.com'], default_country_code: '91' });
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
