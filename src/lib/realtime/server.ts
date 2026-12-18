import 'server-only';
import {
  isRealtimeConfigured,
  publishToAccount,
  publishToUser,
} from '@/server/platform/realtime';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation, MessageReaction } from '@/types';
import type { AccountTopic, RealtimeEventMap } from './events';

/**
 * Typed, best-effort publishing for feature code (route handlers,
 * webhook processing). Realtime is a hint to refetch, never the source
 * of truth, so a failed publish is logged and swallowed: it must not
 * fail the write that triggered it.
 */

/** Skip work (an extra query) done only to build a payload. */
export function realtimeEnabled(): boolean {
  return isRealtimeConfigured();
}

/** One event per payload, to every member of the account. */
export async function publishAccountEvent<T extends AccountTopic>(
  accountId: string,
  topic: T,
  ...events: RealtimeEventMap[T][]
): Promise<void> {
  if (!accountId || events.length === 0) return;
  try {
    await publishToAccount(accountId, topic, events);
  } catch (err) {
    console.error(`[realtime] publish ${topic} failed:`, err);
  }
}

/** A notification change, to its recipient only. */
export async function publishNotificationEvent(
  userId: string,
  ...events: RealtimeEventMap['notifications'][]
): Promise<void> {
  if (!userId || events.length === 0) return;
  try {
    await publishToUser(userId, 'notifications', events);
  } catch (err) {
    console.error('[realtime] publish notifications failed:', err);
  }
}

/**
 * Publish a conversation's current row. Conversation subscribers merge
 * whole rows (unread counts included), so this re-reads the row after a
 * write rather than publishing a partial patch. Skipped, query and all,
 * while realtime isn't configured.
 *
 * Takes the Supabase client the write site already holds; moves to the
 * db module with the rest of the data access in phase 4.
 */
export async function publishConversationRow(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  eventType: 'INSERT' | 'UPDATE' = 'UPDATE'
): Promise<void> {
  if (!realtimeEnabled()) return;
  try {
    const { data, error } = await db
      .from('conversations')
      .select('*')
      .eq('id', conversationId)
      .maybeSingle();
    if (error || !data) return;
    const row = data as Conversation;
    await publishAccountEvent(accountId, 'conversations', {
      eventType,
      new: row,
      old: { id: row.id },
    });
  } catch (err) {
    console.error('[realtime] conversation publish failed:', err);
  }
}

/**
 * Publish every reaction on one message after a reaction write.
 * Reactions are removed by (message, actor), not by id, so a snapshot is
 * simpler and order-proof compared with row-level deletes.
 */
export async function publishReactionsSnapshot(
  db: SupabaseClient,
  accountId: string,
  messageId: string,
  conversationId: string
): Promise<void> {
  if (!realtimeEnabled()) return;
  try {
    const { data, error } = await db
      .from('message_reactions')
      .select('*')
      .eq('message_id', messageId);
    if (error) return;
    await publishAccountEvent(accountId, 'reactions', {
      eventType: 'SNAPSHOT',
      message_id: messageId,
      conversation_id: conversationId,
      reactions: (data ?? []) as MessageReaction[],
    });
  } catch (err) {
    console.error('[realtime] reactions publish failed:', err);
  }
}
