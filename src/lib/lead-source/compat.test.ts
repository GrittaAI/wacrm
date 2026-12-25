import { describe, expect, it, vi } from 'vitest';

import { isMissingLeadSourceColumn, isMissingLeadSourceFunction, withoutLeadSource, writeWithLeadSource } from './compat';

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
