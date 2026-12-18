import type { MessageReaction } from '@/types';
import type { RealtimeEventMap } from '@/lib/realtime/events';

/**
 * Apply one `reactions` topic event to the reactions held for the open
 * conversation. Events for other conversations are ignored (the topic
 * is account-wide). Handles both shapes: row changes (Supabase
 * fallback) and the per-message snapshots the server publishes.
 */
export function applyReactionEvent(
  prev: MessageReaction[],
  event: RealtimeEventMap['reactions'],
  conversationId: string
): MessageReaction[] {
  if (event.eventType === 'SNAPSHOT') {
    if (event.conversation_id !== conversationId) return prev;
    // Replace everything for that message, including optimistic temp
    // rows, which the snapshot now accounts for.
    return [
      ...prev.filter((r) => r.message_id !== event.message_id),
      ...event.reactions,
    ];
  }

  if (event.eventType === 'DELETE') {
    const old = event.old;
    if (!old?.id) return prev;
    if (old.conversation_id && old.conversation_id !== conversationId) {
      return prev;
    }
    return prev.filter((r) => r.id !== old.id);
  }

  const row = event.new;
  if (row.conversation_id !== conversationId) return prev;

  if (event.eventType === 'UPDATE') {
    return prev.map((r) => (r.id === row.id ? row : r));
  }

  if (prev.some((r) => r.id === row.id)) return prev;
  // Swap any matching optimistic temp row for the real one so the pill
  // doesn't double up after a successful POST.
  const tempIdx = prev.findIndex(
    (r) =>
      r.id.startsWith('temp-') &&
      r.message_id === row.message_id &&
      r.actor_type === row.actor_type &&
      r.actor_id === row.actor_id
  );
  if (tempIdx >= 0) {
    const copy = prev.slice();
    copy[tempIdx] = row;
    return copy;
  }
  return [...prev, row];
}
