import { NextResponse } from 'next/server';

import { requireRole } from '@/lib/auth/account';
import { openSheet } from '@/lib/lead-sheets/google';
import { guessColumns, headingRow, headings, parseSheetLink } from '@/lib/lead-sheets/parse';
import { badRequest, sheetFailure } from '@/lib/lead-sheets/settings';
import { LeadSheetError, type SheetPreview } from '@/lib/lead-sheets/types';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { isWahaEnabled } from '@/lib/whatsapp/waha-enabled';

/** POST {url}: can we read this sheet, and which column is which? Saves nothing. */
export async function POST(request: Request) {
  // Only the client site connects sheets for now: DECISIONS.md 2027-01-01.
  if (!isWahaEnabled()) return NextResponse.json({ error: 'not_on_this_site' }, { status: 403 });
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(`lead-sheet:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
    const tab = typeof body?.url === 'string' ? parseSheetLink(body.url) : null;
    if (!tab) return badRequest('bad_link');
    const { access, gid, title, cells } = await openSheet(tab);
    const heads = headings(cells);
    if (!heads.length) throw new LeadSheetError('empty');
    const preview: SheetPreview = {
      spreadsheet_id: tab.spreadsheetId,
      gid,
      title,
      access,
      headings: heads,
      columns: guessColumns(heads),
      rows: cells.slice(headingRow(cells) + 1).filter((r) => r.some((c) => c.trim())).length,
    };
    return NextResponse.json(preview);
  } catch (err) {
    return sheetFailure(err);
  }
}
