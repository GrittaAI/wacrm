import { NextResponse } from 'next/server';

import { requireRole } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { coachingErrorResponse } from '@/lib/coaching/http';
import { CoachingError, isUuid, reviewCheckin } from '@/lib/coaching/service';
import { whatsappMessenger } from '@/lib/coaching/whatsapp-messenger';

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/coaching/checkins/[id]/review  (agent+)
 *   { feedback?: string, send?: boolean }
 *
 * Marks a submitted check-in reviewed; with `send`, the feedback goes
 * to the client on WhatsApp.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const limit = checkRateLimit(`coaching-review:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const { id } = await params;
    if (!isUuid(id)) throw new CoachingError('not_found', 'Check-in not found', 404);
    const body = (await request.json().catch(() => ({}))) as { feedback?: unknown; send?: unknown };
    if (body.feedback != null && typeof body.feedback !== 'string') {
      throw new CoachingError('invalid', 'Invalid feedback');
    }
    const system = createSystemDataClient();
    const result = await reviewCheckin(
      { db: supabase, messenger: whatsappMessenger(system) },
      { accountId, userId },
      { submissionId: id, feedback: (body.feedback as string | undefined) ?? null, send: body.send === true }
    );
    return NextResponse.json(result);
  } catch (err) {
    return coachingErrorResponse(err);
  }
}
