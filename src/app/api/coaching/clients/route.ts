import { NextResponse, after } from 'next/server';

import { requireRole } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { coachingErrorResponse } from '@/lib/coaching/http';
import { makeClient, parseMakeClientInput } from '@/lib/coaching/service';
import { whatsappMessenger } from '@/lib/coaching/whatsapp-messenger';
import { flushNotifications } from '@/lib/notifications/team';

/**
 * POST /api/coaching/clients  (agent+)
 *
 * "Make client": turns a contact (usually an enquiry) into a paying
 * coaching client, closes their open enquiry as won and, when asked,
 * sends the welcome message on WhatsApp.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const limit = checkRateLimit(`coaching-client:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const input = parseMakeClientInput(await request.json().catch(() => null));
    const system = createSystemDataClient();
    const result = await makeClient(
      { db: supabase, system, messenger: whatsappMessenger(system) },
      { accountId, userId },
      input
    );
    // Giving the client a coach tells the coach and the owners/admins.
    after(() => flushNotifications(system, accountId).then(() => undefined));
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return coachingErrorResponse(err);
  }
}
