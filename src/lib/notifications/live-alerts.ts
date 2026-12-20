import type { Notification } from '@/types';

/**
 * How a live notification (the per-user `notifications` realtime topic)
 * is surfaced in an open dashboard tab. Pure, so the rules are testable
 * without a browser.
 *
 *  - toast:   in-app pop-up, whenever the tab is visible
 *  - desktop: OS notification, when the tab is hidden or unfocused and
 *             the user turned desktop alerts on (checked by the caller)
 *  - sound:   a short chime with either
 */
export interface LiveAlertPlan {
  toast: boolean;
  desktop: boolean;
}

export const NO_ALERT: LiveAlertPlan = { toast: false, desktop: false };

/** How long a delivered (id, created_at) pair is remembered for dedupe. */
export const LIVE_DEDUPE_WINDOW_MS = 5 * 60 * 1000;

export function planLiveAlert(
  row: Pick<
    Notification,
    'id' | 'account_id' | 'conversation_id' | 'read_at' | 'created_at'
  >,
  ctx: {
    accountId: string | null;
    documentVisible: boolean;
    documentFocused: boolean;
    /** Conversation open in the inbox, if any (see viewedConversationFromLocation). */
    viewingConversationId: string | null;
    /** Keys already alerted, with when; pruned here. */
    seen: Map<string, number>;
    now?: number;
  }
): LiveAlertPlan {
  if (!ctx.accountId || row.account_id !== ctx.accountId) return NO_ALERT;
  if (row.read_at) return NO_ALERT;

  const now = ctx.now ?? Date.now();
  for (const [key, at] of ctx.seen) {
    if (now - at > LIVE_DEDUPE_WINDOW_MS) ctx.seen.delete(key);
  }
  // A refreshed row (a lead's follow-up) keeps its id but gets a new
  // created_at, so it alerts again; a replayed event doesn't.
  const key = `${row.id}:${row.created_at}`;
  if (ctx.seen.has(key)) return NO_ALERT;
  ctx.seen.set(key, now);

  // Already looking at that conversation: it updates in front of them.
  if (
    ctx.documentVisible &&
    row.conversation_id &&
    row.conversation_id === ctx.viewingConversationId
  ) {
    return NO_ALERT;
  }

  const attentive = ctx.documentVisible && ctx.documentFocused;
  return { toast: ctx.documentVisible, desktop: !attentive };
}
