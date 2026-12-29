import { NextResponse } from 'next/server';

import { checkCronAuth } from '@/lib/cron/auth';
import { checkLeadSheets } from '@/lib/lead-sheets/service';

/**
 * Every minute (EventBridge, x-cron-secret): brings new rows of every
 * connected Google Sheet onto its board. Reaches the database only when
 * a sheet changed (src/lib/lead-sheets/service.ts).
 */
export async function GET(request: Request) {
  const auth = checkCronAuth(request);
  if (auth === 'unconfigured') return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  if (auth === 'unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await checkLeadSheets());
  } catch (err) {
    console.error('[lead-sheets] cron failed:', err);
    return NextResponse.json({ error: 'lead sheet check failed' }, { status: 500 });
  }
}

export const POST = GET;
