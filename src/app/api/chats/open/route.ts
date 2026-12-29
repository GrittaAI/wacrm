import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { createSystemDataClient } from '@/lib/data/server';
import { getT } from '@/lib/i18n/translate';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST {dealId}: the chat with a card's person, started if there is none
 * yet (a lead from a sheet has never written). Sends nothing.
 *
 * An agent sees only chats assigned to them (migration 065), so opening
 * an unassigned one from a card they can see makes it theirs; a
 * teammate's chat stays the teammate's.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await requireRole('agent');
    const limit = checkRateLimit(`open-chat:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const t = getT('LeadSheets.openChat');
    const body = (await request.json().catch(() => null)) as { dealId?: unknown } | null;
    const dealId = typeof body?.dealId === 'string' && UUID_RE.test(body.dealId) ? body.dealId : null;

    // Under the caller's own rights: a card they can't see isn't found.
    const { data: deal } = dealId
      ? await supabase.from('deals').select('id, contact_id').eq('id', dealId).eq('account_id', accountId).maybeSingle()
      : { data: null };
    if (!deal) return NextResponse.json({ error: t('cardNotFound') }, { status: 404 });
    if (!deal.contact_id) return NextResponse.json({ error: t('noContact') }, { status: 422 });

    const db = createSystemDataClient();
    const { id } = await findOrCreateConversationRow(db, accountId, deal.contact_id as string, userId);

    if (role === 'agent') {
      // Only while nobody has it, so two agents can't both take it.
      await db
        .from('conversations')
        .update({ assigned_agent_id: userId, updated_at: new Date().toISOString() })
        .eq('id', id)
        .is('assigned_agent_id', null);
    }
    const { data: visible } = await supabase.from('conversations').select('id').eq('id', id).maybeSingle();
    if (!visible) return NextResponse.json({ error: t('teammates') }, { status: 403 });
    return NextResponse.json({ conversationId: id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
