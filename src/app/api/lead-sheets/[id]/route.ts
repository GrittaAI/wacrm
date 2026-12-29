import { NextResponse } from 'next/server';

import { logAuditEvent } from '@/lib/audit/log-event';
import { requireRole } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { readSheet } from '@/lib/lead-sheets/google';
import { rebuildIndex, syncSheet } from '@/lib/lead-sheets/service';
import { SHEET_ID_RE, badRequest, checkBoard, listSheets, sheetFailure } from '@/lib/lead-sheets/settings';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

type Params = { params: Promise<{ id: string }> };

async function ownSheet(accountId: string, id: string) {
  if (!SHEET_ID_RE.test(id)) return null;
  const { data } = await createSystemDataClient()
    .from('lead_sheets')
    .select('id, title, spreadsheet_id, gid, access')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  return data as { id: string; title: string; spreadsheet_id: string; gid: number; access: 'email' | 'link' } | null;
}

/**
 * PATCH {pipeline_id, stage_id}: where new leads go from now on (cards
 * already made stay). PATCH {}: just look at the sheet now.
 * Either way the sheet is read again at once, whatever the last check said.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(`lead-sheet:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const sheet = await ownSheet(ctx.accountId, (await params).id);
    if (!sheet) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const db = createSystemDataClient();
    if (body.pipeline_id !== undefined || body.stage_id !== undefined) {
      if (!(await checkBoard(ctx, body.pipeline_id, body.stage_id))) return badRequest('bad_board');
      const { error } = await db
        .from('lead_sheets')
        .update({ pipeline_id: body.pipeline_id, stage_id: body.stage_id, updated_at: new Date().toISOString() })
        .eq('id', sheet.id)
        .eq('account_id', ctx.accountId);
      if (error) throw new Error(`lead sheet board: ${error.message}`);
    }
    const cells = await readSheet({ spreadsheetId: sheet.spreadsheet_id, gid: Number(sheet.gid) }, sheet.access);
    const { added } = await syncSheet(sheet.id, cells);
    await rebuildIndex(db);
    return NextResponse.json({ added, sheets: await listSheets(ctx.accountId, db) });
  } catch (err) {
    return sheetFailure(err);
  }
}

/** DELETE: stop reading the sheet. Its cards and people stay. */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin');
    const sheet = await ownSheet(ctx.accountId, (await params).id);
    if (!sheet) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const db = createSystemDataClient();
    const { error } = await db.from('lead_sheets').delete().eq('id', sheet.id).eq('account_id', ctx.accountId);
    if (error) throw new Error(`remove lead sheet: ${error.message}`);
    await logAuditEvent({
      userId: ctx.userId,
      accountId: ctx.accountId,
      action: 'delete',
      category: 'settings',
      changes: { google_sheet: [sheet.title || sheet.spreadsheet_id, null] },
    });
    await rebuildIndex(db);
    return NextResponse.json({ sheets: await listSheets(ctx.accountId, db) });
  } catch (err) {
    return sheetFailure(err);
  }
}
