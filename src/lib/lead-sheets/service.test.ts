import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LeadSheetError } from './types';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  index: null as { built_at: string; sheets: Row[] } | null,
  cells: [] as string[][],
  fail: null as unknown,
  sheet: {} as Row,
  taken: [] as string[],
  clients: 0,
  rpcs: [] as { name: string; args: Row; actor?: unknown }[],
  refuse: '',
  rpcError: null as { message: string } | null,
  updates: [] as Row[],
  notices: [] as Row[],
}));

vi.mock('@/server/platform/storage', () => ({
  readLeadSheetIndex: async () => h.index,
  writeLeadSheetIndex: async (sheets: Row[]) => {
    h.index = { built_at: new Date().toISOString(), sheets };
  },
}));
vi.mock('./google', () => ({
  readSheet: async () => {
    if (h.fail) throw h.fail;
    return h.cells;
  },
}));
vi.mock('@/lib/notifications/team', () => ({
  inboundRecipients: (m: { user_id: string }[]) => m.map((x) => x.user_id),
  flushNotifications: async () => {},
}));
vi.mock('@/lib/data/server', () => ({
  createSystemDataClient: (opts?: { actor?: unknown }) => {
    h.clients++;
    const from = (table: string) => {
      const rows = () =>
        table === 'lead_sheets' ? [h.sheet] : table === 'lead_sheet_rows' ? h.taken.map((row_key) => ({ row_key })) : [{ user_id: 'owner', account_role: 'owner' }];
      const q: Record<string, unknown> = {
        update: (u: Row) => {
          h.updates.push(u);
          Object.assign(h.sheet, u);
          return q;
        },
        insert: async (r: Row[]) => {
          h.notices.push(...r);
          return { error: null };
        },
        maybeSingle: async () => ({ data: { ...(rows()[0] as Row) }, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok),
      };
      for (const m of ['select', 'eq', 'neq', 'order', 'limit', 'range']) q[m] = () => q;
      return q;
    };
    return {
      from,
      rpc: async (name: string, args: Row) => {
        h.rpcs.push({ name, args, actor: opts?.actor });
        if (name === 'sheet_add_leads') {
          if ((args.p_rows as { name: string }[]).some((r) => r.name === h.refuse)) return { data: null, error: { message: 'bad json' } };
          if (h.rpcError) return { data: null, error: h.rpcError };
          const rows = args.p_rows as { key: string; name: string }[];
          h.taken.push(...rows.map((r) => r.key));
          return { data: rows.map((r) => ({ row_key: r.key, result: 'added', contact_id: `c-${r.key}`, name: r.name })), error: null };
        }
        if (name === 'sheet_finish_sync') Object.assign(h.sheet, { content_hash: args.p_hash, error: null, last_synced_at: 'now' });
        return { data: null, error: null };
      },
    };
  },
}));

import { NOTICES_PER_SYNC, checkLeadSheets } from './service';

const sheetOf = (n: number) => [['Name', 'Phone'], ...Array.from({ length: n }, (_, i) => [`P${i}`, `+9198765${String(10000 + i)}`])];
const added = () => h.rpcs.filter((r) => r.name === 'sheet_add_leads').flatMap((r) => r.args.p_rows as Row[]);

beforeEach(() => {
  h.sheet = {
    id: 's1', account_id: 'a1', title: 'Leads', spreadsheet_id: 'x', gid: 0, access: 'link',
    columns: { phone: 'Phone', name: 'Name' }, default_country_code: '91', error: null, last_synced_at: null, content_hash: null,
  };
  Object.assign(h, { index: null, cells: sheetOf(3), fail: null, taken: [], clients: 0, rpcs: [], refuse: '', rpcError: null, updates: [], notices: [] });
});
const next = () => Object.assign(h, { clients: 0, rpcs: [], updates: [], notices: [] });

describe('the minute check', () => {
  it('takes a new sheet in with one summary, as the Google Sheet', async () => {
    expect(await checkLeadSheets()).toEqual({ sheets: 1, synced: 1, added: 3, failed: 0 });
    expect(added()).toHaveLength(3);
    expect(h.rpcs[0].actor).toMatchObject({ kind: 'google_sheet' });
    expect(h.notices).toMatchObject([{ type: 'sheet_leads_summary', title: '3', user_id: 'owner' }]);
  });
  it('never reaches the database while nothing changed', async () => {
    await checkLeadSheets();
    next();
    await checkLeadSheets();
    expect(h.clients).toBe(0);
  });
  it('sends only the new row, with an alert of its own', async () => {
    await checkLeadSheets();
    next();
    h.cells = sheetOf(4);
    expect(await checkLeadSheets()).toMatchObject({ added: 1 });
    expect(added()).toMatchObject([{ name: 'P3' }]);
    expect(h.notices).toMatchObject([{ type: 'sheet_lead', title: 'P3' }]);
  });
  it('sums up a burst', async () => {
    await checkLeadSheets();
    next();
    h.cells = sheetOf(3 + NOTICES_PER_SYNC + 1);
    await checkLeadSheets();
    expect(h.notices).toMatchObject([{ type: 'sheet_leads_summary', title: String(NOTICES_PER_SYNC + 1) }]);
  });
  it('tells once when a sheet stops being shared, and goes on when it is back', async () => {
    await checkLeadSheets();
    next();
    h.fail = new LeadSheetError('not_shared');
    await checkLeadSheets();
    expect(h.notices).toMatchObject([{ type: 'sheet_error', body: 'not_shared' }]);
    next();
    await checkLeadSheets();
    expect(h.clients).toBe(0);
    h.fail = null;
    await checkLeadSheets();
    expect(h.sheet.error).toBeNull();
    expect(added()).toHaveLength(0);
  });
  it('Google having a bad moment changes nothing', async () => {
    await checkLeadSheets();
    next();
    h.fail = new LeadSheetError('unavailable');
    expect(await checkLeadSheets()).toMatchObject({ failed: 1 });
    expect(h.clients).toBe(0);
  });
  it('a renamed phone column stops the sheet once, without waking the database every minute', async () => {
    await checkLeadSheets();
    next();
    h.cells = [['Name', 'Tel'], ['P', '+919876510000']];
    await checkLeadSheets();
    expect(h.sheet.error).toBe('no_phone_column');
    next();
    await checkLeadSheets();
    expect(h.clients).toBe(0);
  });
  it('one row the database refuses is listed, and the others come in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.refuse = 'P1';
    expect(await checkLeadSheets()).toMatchObject({ added: 2, failed: 0 });
    expect(h.rpcs.find((r) => r.name === 'sheet_finish_sync')?.args.p_bad).toMatchObject([{ name: 'P1', row: 3 }]);
  });
  it('a deleted board is reported', async () => {
    h.rpcError = { message: 'lead_sheet_no_board' };
    await checkLeadSheets();
    expect(h.sheet.error).toBe('no_board');
    expect(h.notices).toMatchObject([{ type: 'sheet_error' }]);
  });
  it('tries again after a database error, keeping the rows it took', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.rpcError = { message: 'boom' };
    expect(await checkLeadSheets()).toMatchObject({ failed: 1 });
    h.rpcError = null;
    expect(await checkLeadSheets()).toMatchObject({ added: 3 });
  });
});
