import 'server-only';
import {
  isRealtimeConfigured,
  publishToAccount,
  publishToConversation,
  publishToUser,
} from '@/server/platform/realtime';
import type { DataClient } from '@/lib/data';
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

/**
 * The conversation an event is about, for topics that carry
 * conversation data. Agents may only see conversations assigned to
 * them (migration 065), so these events go to that conversation's
 * audience, not to the whole account.
 */
export function eventConversationId(
  topic: AccountTopic,
  event: RealtimeEventMap[AccountTopic]
): string | null | undefined {
  const e = event as {
    conversation_id?: string;
    new?: { id?: string; conversation_id?: string };
    old?: { id?: string; conversation_id?: string };
  };
  switch (topic) {
    case 'conversations':
      return e.new?.id ?? e.old?.id ?? null;
    case 'messages':
    case 'reactions':
      return e.conversation_id ?? e.new?.conversation_id ?? e.old?.conversation_id ?? null;
    default:
      // Not conversation data (presence): every member.
      return undefined;
  }
}

/**
 * One event per payload. Presence goes to every member of the account;
 * conversation data only to the owners, admins and the assignee of the
 * conversation it is about. A conversation event whose conversation
 * can't be told is dropped rather than sent to everyone.
 */
export async function publishAccountEvent<T extends AccountTopic>(
  accountId: string,
  topic: T,
  ...events: RealtimeEventMap[T][]
): Promise<void> {
  if (!accountId || events.length === 0) return;
  try {
    const byConversation = new Map<string, RealtimeEventMap[T][]>();
    const accountWide: RealtimeEventMap[T][] = [];
    for (const event of events) {
      const conversationId = eventConversationId(topic, event);
      if (conversationId === undefined) {
        accountWide.push(event);
      } else if (conversationId) {
        const list = byConversation.get(conversationId) ?? [];
        list.push(event);
        byConversation.set(conversationId, list);
      } else {
        console.error(`[realtime] ${topic} event without a conversation id dropped`);
      }
    }
    if (accountWide.length > 0) {
      await publishToAccount(accountId, topic, accountWide);
    }
    await Promise.all(
      [...byConversation].map(([conversationId, list]) =>
        publishToConversation(accountId, conversationId, topic, list)
      )
    );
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
 * Takes the data client the write site already holds; may move to a
 * db module with the rest of the data access in phase 4.
 */
export async function publishConversationRow(
  db: DataClient,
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
  db: DataClient,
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
