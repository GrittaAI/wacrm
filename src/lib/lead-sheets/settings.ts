import 'server-only';
import { NextResponse } from 'next/server';

import { toErrorResponse, type AccountContext } from '@/lib/auth/account';
import { createSystemDataClient, type DataClient } from '@/lib/data/server';
import { getT } from '@/lib/i18n/translate';

import { sheetUrl } from './parse';
import { LeadSheetError, SHEET_FIELDS, type LeadSheetView, type SheetColumns, type SheetError } from './types';

/** What the /api/lead-sheets routes share. Every query names the caller's account: these tables have no browser role. */

export const MAX_SHEETS = 20;
const BAD_SHOWN = 5;
export const SHEET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A problem with the sheet or the request, as {code} for the card to put into words. */
export function sheetFailure(err: unknown): NextResponse {
  if (err instanceof LeadSheetError) {
    const status = err.code === 'unavailable' ? 503 : 422;
    return NextResponse.json({ error: getT('LeadSheets.errors')(err.code), code: err.code }, { status });
  }
  return toErrorResponse(err);
}

export function badRequest(code: string): NextResponse {
  return NextResponse.json({ error: getT('LeadSheets.errors')(code), code }, { status: 400 });
}

/** The columns as a request sends them: known fields, headings that are really in the sheet, each used once. */
export function cleanColumns(input: unknown, heads: readonly string[]): SheetColumns | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const f of SHEET_FIELDS) {
    const v = raw[f];
    if (typeof v === 'string' && heads.includes(v) && !Object.values(out).includes(v)) out[f] = v;
  }
  return out.phone ? (out as SheetColumns) : null;
}

export function cleanCountryCode(input: unknown): string | null | undefined {
  if (input === null || input === undefined || input === '') return null;
  const cc = String(input).trim().replace(/^\+/, '');
  return /^[1-9]\d{0,3}$/.test(cc) ? cc : undefined;
}

/** The board and stage, if they are this account's. */
export async function checkBoard(ctx: AccountContext, pipelineId: unknown, stageId: unknown): Promise<boolean> {
  if (typeof pipelineId !== 'string' || typeof stageId !== 'string') return false;
  if (!SHEET_ID_RE.test(pipelineId) || !SHEET_ID_RE.test(stageId)) return false;
  // Under the caller's own rights: a board of another account isn't found.
  const { data: board } = await ctx.supabase
    .from('pipelines').select('id').eq('id', pipelineId).eq('account_id', ctx.accountId).maybeSingle();
  if (!board) return false;
  const { data: stage } = await ctx.supabase
    .from('pipeline_stages').select('id').eq('id', stageId).eq('pipeline_id', pipelineId).maybeSingle();
  return !!stage;
}

export async function listSheets(accountId: string, db: DataClient = createSystemDataClient()): Promise<LeadSheetView[]> {
  const { data, error } = await db
    .from('lead_sheets')
    .select('id, title, spreadsheet_id, gid, access, columns, default_country_code, pipeline_id, stage_id, error, last_synced_at')
    .eq('account_id', accountId)
    .order('created_at');
  if (error) throw new Error(`lead sheets: ${error.message}`);
  return Promise.all(
    (data ?? []).map(async (s) => {
      const id = s.id as string;
      const [added, bad] = await Promise.all([
        db.from('lead_sheet_rows').select('row_key', { count: 'exact', head: true }).eq('sheet_id', id).eq('result', 'added'),
        db.from('lead_sheet_rows').select('row_number, name, phone', { count: 'exact' })
          .eq('sheet_id', id).eq('result', 'bad_phone').order('row_number').limit(BAD_SHOWN),
      ]);
      return {
        id,
        title: s.title as string,
        url: sheetUrl(s.spreadsheet_id as string, Number(s.gid)),
        access: s.access as LeadSheetView['access'],
        columns: s.columns as SheetColumns,
        headings: null,
        default_country_code: (s.default_country_code as string | null) ?? null,
        pipeline_id: (s.pipeline_id as string | null) ?? null,
        stage_id: (s.stage_id as string | null) ?? null,
        error: (s.error as SheetError | null) ?? null,
        last_synced_at: (s.last_synced_at as string | null) ?? null,
        added: added.count ?? 0,
        bad_count: bad.count ?? 0,
        bad_rows: (bad.data ?? []).map((r) => ({
          row: Number(r.row_number),
          name: (r.name as string | null) || null,
          phone: (r.phone as string | null) || null,
        })),
      };
    }),
  );
}
