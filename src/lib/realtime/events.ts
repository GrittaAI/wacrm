import type {
  Conversation,
  Message,
  MessageReaction,
  Notification,
} from '@/types';
import type { StoredPresence } from '@/lib/presence';

/**
 * The live-update contract between the server (which publishes) and the
 * browser (which subscribes). Shared by both sides, so no I/O here.
 *
 * Each topic is one channel per user: `/user/<cognito sub>/<topic>`.
 * Payloads keep the shape Supabase Realtime's postgres_changes gave the
 * hooks (`eventType` / `new` / `old`), so the hooks' merge logic is
 * unchanged; the only addition is the reactions snapshot below.
 */

export type RowEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface RowChange<T> {
  eventType: RowEventType;
  /**
   * The row after the change (empty object for DELETE). INSERT and
   * conversation UPDATEs carry the whole row; a message UPDATE may carry
   * only `id`, `conversation_id` and the changed columns (status
   * receipts), which subscribers merge into what they hold.
   */
  new: T;
  /** Only what the publisher knows of the previous row; at least `id` for DELETE. */
  old: Partial<T>;
}

/**
 * Every reaction on one message, after a write. Reactions are removed by
 * (message, actor) rather than by id, so the server publishes the whole
 * set for the message instead of row-level deletes.
 */
export interface ReactionsSnapshot {
  eventType: 'SNAPSHOT';
  message_id: string;
  conversation_id: string;
  reactions: MessageReaction[];
}

export interface PresenceChangeRow {
  user_id: string;
  account_id: string;
  status: StoredPresence;
  last_seen_at: string;
}

export interface RealtimeEventMap {
  /** Account-wide: messages of the account's conversations. */
  messages: RowChange<Message>;
  /** Account-wide: conversation rows (no joins, like postgres_changes). */
  conversations: RowChange<Conversation>;
  /** Account-wide. */
  reactions: RowChange<MessageReaction> | ReactionsSnapshot;
  /** Per recipient: only the notification's `user_id` gets it. */
  notifications: RowChange<Notification>;
  /** Account-wide: member_presence rows. */
  presence: RowChange<PresenceChangeRow>;
}

export type RealtimeTopic = keyof RealtimeEventMap;

/** Topics fanned out to every member of an account. */
export type AccountTopic = Exclude<RealtimeTopic, 'notifications'>;

export const REALTIME_TOPICS = [
  'messages',
  'conversations',
  'reactions',
  'notifications',
  'presence',
] as const satisfies readonly RealtimeTopic[];

/** The table each topic mirrors (used by the Supabase fallback transport). */
export const TOPIC_TABLES: Record<RealtimeTopic, string> = {
  messages: 'messages',
  conversations: 'conversations',
  reactions: 'message_reactions',
  notifications: 'notifications',
  presence: 'member_presence',
};

export function isRealtimeTopic(value: string): value is RealtimeTopic {
  return (REALTIME_TOPICS as readonly string[]).includes(value);
}
