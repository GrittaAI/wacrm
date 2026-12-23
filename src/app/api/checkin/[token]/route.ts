import { NextResponse, after } from 'next/server';

import { createSystemDataClient } from '@/lib/data/server';
import { loadCoachingSettings } from '@/lib/coaching/service';
import { loadCheckin, publicView, saveCheckin } from '@/lib/coaching/public-checkin';
import { limitPublicCheckin, linkGone, NO_STORE } from '@/lib/coaching/public-route';
import { flushNotifications } from '@/lib/notifications/team';

type Params = { params: Promise<{ token: string }> };

/**
 * GET  /api/checkin/[token]  — the week's questions and saved answers
 * POST /api/checkin/[token]  { answers, photos, note, submit }
 *
 * Public: the token in the client's WhatsApp link is the only key.
 */
export async function GET(request: Request, { params }: Params) {
  const limited = limitPublicCheckin(request);
  if (limited) return limited;
  const { token } = await params;
  try {
    const view = await loadCheckin(createSystemDataClient(), token);
    if (!view) return linkGone();
    return NextResponse.json(publicView(view), { headers: NO_STORE });
  } catch (err) {
    console.error('[checkin] load failed:', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: Params) {
  const limited = limitPublicCheckin(request);
  if (limited) return limited;
  const { token } = await params;
  try {
    const system = createSystemDataClient();
    const body = await request.json().catch(() => null);
    const result = await saveCheckin(system, token, body, async (accountId) =>
      (await loadCoachingSettings(system, accountId)).timezone
    );
    if (!result.ok && result.reason === 'not_found') return linkGone();
    if (!result.ok) {
      return NextResponse.json({ error: 'Some answers need another look', errors: result.errors }, { status: 400 });
    }
    // Sending a check-in tells the coach and the owners/admins (a
    // database trigger, migration 072); deliver it once the reply is out.
    if (result.status === 'submitted') {
      after(() => flushNotifications(system).then(() => undefined));
    }
    return NextResponse.json({ status: result.status }, { headers: NO_STORE });
  } catch (err) {
    console.error('[checkin] save failed:', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
