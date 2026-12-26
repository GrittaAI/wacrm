import { describe, expect, it, vi } from 'vitest';

import { isMissingLeadSourceColumn, isMissingLeadSourceFunction, readWithLeadSource, withoutLeadSource, writeWithLeadSource } from './compat';

const missingColumn = { code: '42703', message: 'column "lead_source" of relation "contacts" does not exist' };

describe('lead source compat (the app live a moment before migration 080)', () => {
  it('recognises only a missing lead source column or function', () => {
    expect(isMissingLeadSourceColumn(missingColumn)).toBe(true);
    expect(isMissingLeadSourceColumn({ code: '42703', message: 'column "nickname" does not exist' })).toBe(false);
    expect(isMissingLeadSourceColumn({ code: '23505', message: 'duplicate key lead_source' })).toBe(false);
    expect(isMissingLeadSourceColumn(null)).toBe(false);
    expect(isMissingLeadSourceFunction({ code: 'PGRST202', message: 'open_enquiry_for_contact(p_lead_source, ...) not found' })).toBe(true);
    expect(isMissingLeadSourceFunction({ code: 'PGRST202', message: 'something_else() not found' })).toBe(false);
  });

  it('strips the two lead source fields from a row or rows, without touching the original', () => {
    const row = { phone: '+1', lead_source: 'import', lead_source_detail: {} };
    expect(withoutLeadSource(row)).toEqual({ phone: '+1' });
    expect(row).toHaveProperty('lead_source', 'import');
    expect(withoutLeadSource([row, { ...row, phone: '+2' }])).toEqual([{ phone: '+1' }, { phone: '+2' }]);
  });

  it('writes once when the columns exist', async () => {
    const write = vi.fn(async () => ({ data: { id: 'c1' }, error: null }));
    const res = await writeWithLeadSource({ phone: '+1', lead_source: 'manual' }, write);
    expect(res).toEqual({ data: { id: 'c1' }, error: null });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('retries once without the lead source when the column is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const write = vi
      .fn<(row: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>()
      .mockResolvedValueOnce({ data: null, error: missingColumn })
      .mockResolvedValueOnce({ data: { id: 'c1' }, error: null });
    const res = await writeWithLeadSource({ phone: '+1', lead_source: 'import', lead_source_detail: {} }, write);
    expect(res.data).toEqual({ id: 'c1' });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0]).toEqual({ phone: '+1' });
    warn.mockRestore();
  });

  it('passes any other error back as it was, without a retry', async () => {
    const dup = { code: '23505', message: 'duplicate key value' };
    const write = vi.fn(async () => ({ data: null, error: dup }));
    const res = await writeWithLeadSource({ phone: '+1', lead_source: 'manual' }, write);
    expect(res.error).toBe(dup);
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('readWithLeadSource', () => {
  it('reads again without the lead source when the database has none yet', async () => {
    const calls: boolean[] = [];
    const res = await readWithLeadSource(async (withSource) => {
      calls.push(withSource);
      return withSource
        ? { data: null, error: { code: '42703', message: 'column contacts.lead_source does not exist' } }
        : { data: [1], error: null };
    });
    expect(calls).toEqual([true, false]);
    expect(res).toEqual({ data: [1], error: null });
  });

  it('also when the function has no p_lead_sources argument yet', async () => {
    const calls: boolean[] = [];
    await readWithLeadSource(async (withSource) => {
      calls.push(withSource);
      return withSource ? { error: { code: 'PGRST202', message: 'filter_contacts_by_tags(p_lead_sources, ...) not found' } } : { error: null };
    });
    expect(calls).toEqual([true, false]);
  });

  it('reads once when it works, and passes any other error back', async () => {
    const calls: boolean[] = [];
    const res = await readWithLeadSource(async (withSource) => {
      calls.push(withSource);
      return { error: { code: '42501', message: 'denied' } };
    });
    expect(calls).toEqual([true]);
    expect(res.error).toEqual({ code: '42501', message: 'denied' });
  });
});
