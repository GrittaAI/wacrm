/**
 * Lead source writes that survive the app going live before migration
 * 080 (DECISIONS.md 2026-12-25, "Lead source: app before migration").
 *
 * db-deploy (080) runs on the push to main at the same time as Amplify
 * builds the app, so for a few minutes the new code can meet a database
 * without the lead_source columns, or with 069's
 * open_enquiry_for_contact(uuid, uuid, uuid). Without this, inserting a
 * WhatsApp contact would fail on the unknown column and the message
 * would be lost. These helpers retry once without the lead source; the
 * database fills it later (080's back-fill) for any row made meanwhile.
 *
 * Reads too: a list that selects or filters on the lead source
 * (the Opportunity board, Contacts) is read once more without it, and
 * shows no chips or filter results meanwhile.
 *
 * TODO(lead-source): remove this file and its callers once migration
 * 080 is live on both sites (crm.grittaai.com and chat.grittaai.com).
 *
 * Pure: no imports from the data layer.
 */

const LEAD_SOURCE_COLUMNS = ['lead_source', 'lead_source_detail'] as const;

interface MaybeError {
  code?: string | null;
  message?: string | null;
}

/** The data layer's "column does not exist" (42703) for a lead source column. */
export function isMissingLeadSourceColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as MaybeError;
  return e.code === '42703' && /lead_source/.test(e.message ?? '');
}

/** The data layer's "no such function" (PGRST202) for a call that passed the lead source arguments. */
export function isMissingLeadSourceFunction(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as MaybeError;
  return e.code === 'PGRST202' && /p_lead_source/.test(e.message ?? '');
}

/** The row without its lead source fields (a copy; arrays map row by row). */
export function withoutLeadSource<T extends Record<string, unknown>>(row: T): Omit<T, 'lead_source' | 'lead_source_detail'>;
export function withoutLeadSource<T extends Record<string, unknown>>(rows: T[]): Omit<T, 'lead_source' | 'lead_source_detail'>[];
export function withoutLeadSource<T extends Record<string, unknown>>(rows: T | T[]) {
  const strip = (row: T) => {
    const copy: Record<string, unknown> = { ...row };
    for (const c of LEAD_SOURCE_COLUMNS) delete copy[c];
    return copy as Omit<T, 'lead_source' | 'lead_source_detail'>;
  };
  return Array.isArray(rows) ? rows.map(strip) : strip(rows);
}

/**
 * Runs `write(row)`; if the database doesn't have the lead source
 * columns yet, runs it once more without them. Anything else (a
 * duplicate, a check) comes back as it was.
 */
export async function writeWithLeadSource<Row extends Record<string, unknown> | Record<string, unknown>[], R extends { error: unknown }>(
  row: Row,
  write: (row: Row) => PromiseLike<R>,
): Promise<R> {
  const first = await write(row);
  if (!isMissingLeadSourceColumn(first.error)) return first;
  console.warn('[lead-source] columns missing (migration 080 not applied yet); writing without them');
  return write(withoutLeadSource(row as never) as unknown as Row);
}

/**
 * Runs `read(true)` (with the lead source columns, filter or argument);
 * if the database doesn't have them yet (before migration 080), runs
 * `read(false)` once instead. Anything else comes back as it was.
 */
export async function readWithLeadSource<R extends { error: unknown }>(read: (withLeadSource: boolean) => PromiseLike<R>): Promise<R> {
  const first = await read(true);
  if (!isMissingLeadSourceColumn(first.error) && !isMissingLeadSourceFunction(first.error)) return first;
  console.warn('[lead-source] not in the database yet (migration 080 not applied); reading without it');
  return read(false);
}
