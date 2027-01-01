import { NextResponse } from 'next/server';

import { logAuditEvent } from '@/lib/audit/log-event';
import { requireRole } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { isUniqueViolation } from '@/lib/contacts/dedupe';
import { openSheet, sheetsEmail } from '@/lib/lead-sheets/google';
import { headings, parseSheetLink } from '@/lib/lead-sheets/parse';
import { refreshIndex, syncSheet } from '@/lib/lead-sheets/service';
import {
  MAX_SHEETS,
  badRequest,
  checkBoard,
  cleanColumns,
  cleanCountryCode,
  listSheets,
  sheetFailure,
} from '@/lib/lead-sheets/settings';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { isWahaEnabled } from '@/lib/whatsapp/waha-enabled';

/** GET: the account's connected sheets, and the address to share one with. */
export async function GET() {
  try {
    const ctx = await requireRole('admin');
    // Puts right an index that missed a change (a storage hiccup).
    await refreshIndex();
    return NextResponse.json({ email: sheetsEmail(), sheets: await listSheets(ctx.accountId) });
  } catch (err) {
    return sheetFailure(err);
  }
}

/**
 * POST {url, columns, pipeline_id, stage_id, default_country_code}:
 * connects a sheet and brings in what is in it now.
 */
export async function POST(request: Request) {
  // Only the client site connects sheets for now: DECISIONS.md 2027-01-01.
  if (!isWahaEnabled()) return NextResponse.json({ error: 'not_on_this_site' }, { status: 403 });
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(`lead-sheet:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const tab = typeof body?.url === 'string' ? parseSheetLink(body.url) : null;
    if (!body || !tab) return badRequest('bad_link');
    const cc = cleanCountryCode(body.default_country_code);
    if (cc === undefined) return badRequest('bad_country_code');
    if (!(await checkBoard(ctx, body.pipeline_id, body.stage_id))) return badRequest('bad_board');

    const { access, gid, title, cells } = await openSheet(tab);
    const columns = cleanColumns(body.columns, headings(cells));
    if (!columns) return badRequest('bad_columns');

    const db = createSystemDataClient();
    const { count } = await db
      .from('lead_sheets').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId);
    if ((count ?? 0) >= MAX_SHEETS) return badRequest('too_many');
    const { data, error } = await db
      .from('lead_sheets')
      .insert({
        account_id: ctx.accountId,
        created_by: ctx.userId,
        spreadsheet_id: tab.spreadsheetId,
        gid,
        title,
        access,
        columns,
        default_country_code: cc,
        pipeline_id: body.pipeline_id,
        stage_id: body.stage_id,
      })
      .select('id')
      .single();
    if (error || !data) {
      if (isUniqueViolation(error)) return badRequest('already_connected');
      throw new Error(`connect lead sheet: ${error?.message}`);
    }
    await logAuditEvent({
      userId: ctx.userId,
      accountId: ctx.accountId,
      action: 'create',
      category: 'settings',
      changes: { google_sheet: [null, title || tab.spreadsheetId] },
    });
    // The sheet is connected either way; a pass that breaks off is
    // finished by the minute check.
    let added = 0;
    try {
      added = (await syncSheet(data.id as string, cells)).added;
    } catch (err) {
      console.error('[lead-sheets] first pass:', err);
    }
    await refreshIndex(db);
    return NextResponse.json({ added, sheets: await listSheets(ctx.accountId, db) }, { status: 201 });
  } catch (err) {
    return sheetFailure(err);
  }
}
