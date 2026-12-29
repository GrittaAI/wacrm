import 'server-only';

import { createSystemDataClient, type DataClient } from '@/lib/data/server';
import { flushNotifications, inboundRecipients, type TeamMember } from '@/lib/notifications/team';
import {
  readLeadSheetIndex,
  writeLeadSheetIndex,
  type LeadSheetIndexEntry,
} from '@/server/platform/storage';

import { readSheet } from './google';
import { readLeads, sheetHash, type BadRow, type SheetLead } from './parse';
import { LeadSheetError, type SheetColumns, type SheetError } from './types';

/**
 * Taking a connected sheet's rows in (migration 081; DECISIONS.md,
 * 2026-12-29). Once a minute checkLeadSheets() downloads every connected
 * sheet and compares it with what was last taken in, using only the
 * index file in storage; the database is reached only for a sheet that
 * changed, or that stopped or started working.
 */

const BATCH = 50;
/** New leads in one pass told one by one; more get a single summary. */
export const NOTICES_PER_SYNC = 5;
const PARALLEL = 5;
const REBUILD_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Errors about what is in the sheet or how it is set up here: nothing
 * changes until the sheet does (or Settings, which clears the error), so
 * the same content isn't tried again.
 */
const ABOUT_CONTENT: ReadonlySet<string> = new Set(['empty', 'no_phone_column', 'no_board', 'too_big']);

interface SheetRow {
  id: string;
  account_id: string;
  title: string;
  spreadsheet_id: string;
  gid: number;
  access: 'email' | 'link';
  columns: SheetColumns;
  default_country_code: string | null;
  error: SheetError | null;
  last_synced_at: string | null;
}

/** Rewrites the index from the database. Call after any change to lead_sheets. */
export async function rebuildIndex(db: DataClient = createSystemDataClient()): Promise<LeadSheetIndexEntry[]> {
  let sheets = await readSheets(db);
  // Someone may connect a sheet between the read and the write; written
  // over, it would go unread until the daily rebuild. So look again after
  // writing, until what was written is what is there.
  for (let i = 0; i < 4; i++) {
    await writeLeadSheetIndex(sheets);
    const now = await readSheets(db);
    if (JSON.stringify(now) === JSON.stringify(sheets)) break;
    sheets = now;
  }
  return sheets;
}

async function readSheets(db: DataClient): Promise<LeadSheetIndexEntry[]> {
  const { data, error } = await db
    .from('lead_sheets')
    .select('id, spreadsheet_id, gid, access, content_hash, error')
    .order('created_at')
    .order('id')
    .limit(5000);
  if (error) throw new Error(`lead sheets: ${error.message}`);
  return ((data ?? []) as LeadSheetIndexEntry[]).map((s) => ({ ...s, gid: Number(s.gid) }));
}

/** rebuildIndex for a request that has already done its work: a failure is logged, and the next Settings visit puts it right. */
export async function refreshIndex(db?: DataClient): Promise<void> {
  try {
    await rebuildIndex(db);
  } catch (err) {
    console.error('[lead-sheets] index not written:', err);
  }
}

export interface CheckResult {
  sheets: number;
  synced: number;
  added: number;
  failed: number;
}

/** The minute check. Safe to run twice at once: a row is only ever taken once. */
export async function checkLeadSheets(): Promise<CheckResult> {
  const index = await readLeadSheetIndex();
  const stale = !index || !(Date.now() - Date.parse(index.built_at) < REBUILD_AFTER_MS);
  const sheets = stale ? await rebuildIndex() : index.sheets;
  const result: CheckResult = { sheets: sheets.length, synced: 0, added: 0, failed: 0 };
  let changed = false;

  const queue = [...sheets];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        const outcome = await checkOne(s);
        if (outcome.changed) changed = true;
        if (outcome.added !== null) {
          result.synced++;
          result.added += outcome.added;
        }
      } catch (err) {
        result.failed++;
        if (!(err instanceof LeadSheetError)) console.error('[lead-sheets] check failed:', s.id, err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, sheets.length) }, worker));
  if (changed) await rebuildIndex();
  return result;
}

async function checkOne(s: LeadSheetIndexEntry): Promise<{ changed: boolean; added: number | null }> {
  let cells: string[][];
  try {
    cells = await readSheet({ spreadsheetId: s.spreadsheet_id, gid: s.gid }, s.access);
  } catch (err) {
    if (!(err instanceof LeadSheetError) || err.code === 'unavailable') throw err;
    if (err.code === s.error) return { changed: false, added: null };
    await failSheet(createSystemDataClient(), s.id, err.code, null);
    return { changed: true, added: null };
  }
  const hash = sheetHash(cells);
  if (hash === s.content_hash && (s.error === null || ABOUT_CONTENT.has(s.error))) return { changed: false, added: null };
  const { added } = await syncSheet(s.id, cells);
  return { changed: true, added };
}

/** Notes why a sheet can't be taken in and, when that is news, tells the owners and admins. */
async function failSheet(db: DataClient, sheetId: string, code: SheetError, hash: string | null): Promise<void> {
  const { data } = await db.from('lead_sheets').select('account_id, title, error').eq('id', sheetId).maybeSingle();
  if (!data) return;
  const { error } = await db
    .from('lead_sheets')
    .update({ error: code, ...(hash ? { content_hash: hash } : {}), updated_at: new Date().toISOString() })
    .eq('id', sheetId);
  if (error) throw new Error(`lead sheet error: ${error.message}`);
  if (data.error !== code) {
    await notify(db, data.account_id as string, [{ type: 'sheet_error', title: (data.title as string) || '', body: code, contactId: null }]);
  }
}

/**
 * Takes one sheet's cells in: every row not taken before becomes a card.
 * Doesn't touch the index; the caller rebuilds it.
 */
export async function syncSheet(sheetId: string, cells: string[][]): Promise<{ added: number; error: SheetError | null }> {
  const db = createSystemDataClient();
  const { data, error } = await db
    .from('lead_sheets')
    .select('id, account_id, title, spreadsheet_id, gid, access, columns, default_country_code, error, last_synced_at')
    .eq('id', sheetId)
    .maybeSingle();
  if (error) throw new Error(`lead sheet: ${error.message}`);
  if (!data) return { added: 0, error: null };
  const sheet = data as SheetRow;
  const hash = sheetHash(cells);

  const read = cells.length ? readLeads(cells, sheet.columns, sheet.default_country_code) : null;
  if (!read) {
    const code: SheetError = cells.some((r) => r.some((c) => c.trim())) ? 'no_phone_column' : 'empty';
    await failSheet(db, sheetId, code, hash);
    return { added: 0, error: code };
  }

  // Only the rows not taken yet go to the writer (its own check stays
  // the guarantee), so one new lead in a sheet of thousands is one batch.
  const taken = await takenKeys(db, sheetId);
  const fresh = read.leads.filter((l) => !taken.has(l.key));
  const asSheet = createSystemDataClient({ actor: { kind: 'google_sheet', label: sheet.title || 'Google Sheet' } });
  const added: { name: string; contactId: string; ad: string }[] = [];
  const adByKey = new Map(fresh.map((l) => [l.key, l.detail.ad_name ?? '']));
  const add = (leads: SheetLead[]) => asSheet.rpc('sheet_add_leads', { p_sheet_id: sheetId, p_rows: leads });
  const refused: BadRow[] = [];
  for (let i = 0; i < fresh.length; i += BATCH) {
    const batch = fresh.slice(i, i + BATCH);
    let { data: rows, error: addError } = await add(batch);
    if (addError && batch.length > 1 && !/lead_sheet_no_board/.test(addError.message)) {
      // One row the database refuses must not hold up the rest: take the
      // batch row by row and list that one as a row to fix. When none
      // gets in, the trouble isn't the rows.
      const taken: unknown[] = [];
      const failed: SheetLead[] = [];
      for (const lead of batch) {
        const one = await add([lead]);
        if (one.error) {
          failed.push(lead);
          if (!taken.length && failed.length >= 3) break;
        } else taken.push(...((one.data ?? []) as unknown[]));
      }
      if (taken.length) {
        console.error('[lead-sheets] rows refused:', sheetId, failed.length, addError.message);
        refused.push(...failed.map((l) => ({ key: `bad:${l.key}`.slice(0, 180), row: l.row, name: l.name, phone: l.phone })));
        rows = taken;
        addError = null;
      }
    }
    if (addError) {
      if (/lead_sheet_no_board/.test(addError.message)) {
        await failSheet(db, sheetId, 'no_board', hash);
        return { added: added.length, error: 'no_board' };
      }
      // What earlier batches took stays taken; the next check goes on.
      await tellAdded(db, sheet, added);
      throw new Error(`lead sheet rows: ${addError.message}`);
    }
    for (const r of (rows ?? []) as { row_key: string; result: string; contact_id: string; name: string }[]) {
      if (r.result === 'added') added.push({ name: r.name, contactId: r.contact_id, ad: adByKey.get(r.row_key) ?? '' });
    }
  }
  const { error: doneError } = await db.rpc('sheet_finish_sync', {
    p_sheet_id: sheetId,
    p_bad: [...refused, ...read.bad].slice(0, 500),
    p_hash: hash,
  });
  if (doneError) throw new Error(`lead sheet finish: ${doneError.message}`);
  await tellAdded(db, sheet, added);
  return { added: added.length, error: null };
}

async function takenKeys(db: DataClient, sheetId: string): Promise<Set<string>> {
  const PAGE = 1000;
  const keys = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('lead_sheet_rows')
      .select('row_key')
      .eq('sheet_id', sheetId)
      .neq('result', 'bad_phone')
      .order('row_key')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`lead sheet keys: ${error.message}`);
    for (const r of data ?? []) keys.add(r.row_key as string);
    if ((data ?? []).length < PAGE) return keys;
  }
}

/** The first pass over a sheet (its past leads) and a burst get one summary; otherwise one alert per lead. */
async function tellAdded(db: DataClient, sheet: SheetRow, added: { name: string; contactId: string; ad: string }[]) {
  if (!added.length) return;
  const one = sheet.last_synced_at !== null && added.length <= NOTICES_PER_SYNC;
  await notify(
    db,
    sheet.account_id,
    one
      ? added.map((a) => ({ type: 'sheet_lead', title: a.name, body: a.ad, contactId: a.contactId }))
      : [{ type: 'sheet_leads_summary', title: String(added.length), body: sheet.title, contactId: null }],
  );
}

/** Owners and admins, like any new lead. Best-effort: never throws. */
async function notify(
  db: DataClient,
  accountId: string,
  notices: { type: string; title: string; body: string; contactId: string | null }[],
): Promise<void> {
  try {
    const { data: members } = await db.from('profiles').select('user_id, account_role').eq('account_id', accountId);
    const recipients = inboundRecipients((members ?? []) as TeamMember[], null);
    if (!recipients.length) return;
    const { error } = await db.from('notifications').insert(
      recipients.flatMap((userId) =>
        notices.map((n) => ({
          account_id: accountId,
          user_id: userId,
          type: n.type,
          conversation_id: null,
          contact_id: n.contactId,
          actor_user_id: null,
          title: n.title.slice(0, 200),
          body: n.body.slice(0, 200),
        })),
      ),
    );
    if (error) {
      console.error('[lead-sheets] notification failed:', error.message);
      return;
    }
    await flushNotifications(db, accountId);
  } catch (err) {
    console.error('[lead-sheets] notification failed:', err);
  }
}
