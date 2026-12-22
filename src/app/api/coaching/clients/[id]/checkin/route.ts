import { NextResponse } from 'next/server';

import { requireRole } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { coachingErrorResponse } from '@/lib/coaching/http';
import { appOrigin } from '@/lib/coaching/origin';
import { CoachingError, isUuid, sendCheckinNow } from '@/lib/coaching/service';
import { whatsappMessenger } from '@/lib/coaching/whatsapp-messenger';

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/coaching/clients/[id]/checkin  (agent+)  { send?: boolean }
 *
 * Opens this week's check-in now (or gives the open one a fresh link)
 * and sends it on WhatsApp. The link comes back either way, so the
 * coach can copy it when WhatsApp can't deliver.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const limit = checkRateLimit(`coaching-checkin:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    if (!isUuid(id)) throw new CoachingError('not_found', 'Client not found', 404);
    const body = (await request.json().catch(() => ({}))) as { send?: unknown };
    const system = createSystemDataClient();
    const result = await sendCheckinNow(
      { db: supabase, messenger: whatsappMessenger(system), origin: appOrigin(request) },
      { accountId, userId },
      id,
      { send: body?.send !== false }
    );
    return NextResponse.json(result);
  } catch (err) {
    return coachingErrorResponse(err);
  }
}
