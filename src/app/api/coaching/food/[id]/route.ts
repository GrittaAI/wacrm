import { NextResponse } from 'next/server';

import { requireRole } from '@/lib/auth/account';
import { coachingErrorResponse } from '@/lib/coaching/http';
import { CoachingError, isUuid, moveFoodEntry } from '@/lib/coaching/service';
import { MEALS, type Meal } from '@/lib/coaching/types';

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/coaching/food/[id]  (agent+)
 *   { meal: 'breakfast'|'lunch'|'snacks'|'dinner'|'other' } — refile it
 *   { progress: true } — it was a progress photo after all
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { id } = await params;
    if (!isUuid(id)) throw new CoachingError('not_found', 'Meal not found', 404);
    const body = (await request.json().catch(() => ({}))) as { meal?: unknown; progress?: unknown };
    if (body.progress === true) {
      await moveFoodEntry(supabase, accountId, id, { progress: true });
    } else if (typeof body.meal === 'string' && (MEALS as readonly string[]).includes(body.meal)) {
      await moveFoodEntry(supabase, accountId, id, { meal: body.meal as Meal });
    } else {
      throw new CoachingError('invalid', 'Invalid meal');
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return coachingErrorResponse(err);
  }
}
