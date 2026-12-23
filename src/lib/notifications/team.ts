import type { DataClient } from '@/lib/data';
import type { AccountRole } from '@/lib/auth/roles';
import type { Notification } from '@/types';
import { publishNotificationEvent } from '@/lib/realtime/server';
import { pushNotifications } from './web-push';
import {
  buildNotificationContent,
  type NotifiableMessage,
} from './browser-notify';

/**
 * Team notifications: who hears about what, and getting rows that a
 * database transaction created out to their recipients live.
 *
 * Rows come from two places:
 *  - the app, when a lead writes in (notifyInboundMessage, below);
 *  - triggers, when a conversation is assigned or a teammate changes its
 *    status (migrations 027/055/066, extended to owners/admins in 072),
 *    or a coaching client sends a check-in (072).
 * Neither can publish while writing, so every row starts undelivered
 * (`delivered_at` NULL) and flushNotifications claims and publishes
 * them after the write, live to open tabs and by Web Push to every
 * browser the recipient turned notifications on in. Callers flush
 * after anything that may have
 * created rows; the automations cron flushes too, as a safety net.
 */

export interface TeamMember {
  user_id: string;
  account_role: AccountRole;
}

/**
 * Who hears about a lead's message: the assigned agent when there is
 * one, plus every owner and admin, who oversee all chats (assigned or
 * not; see docs/DECISIONS.md, "Notifications reach everyone
 * responsible"). Viewers never; the person who caused the event never.
 */
export function inboundRecipients(
  members: readonly TeamMember[],
  assignedAgentId: string | null | undefined,
  excludeUserId?: string | null
): string[] {
  const eligible = members.filter((m) => m.account_role !== 'viewer');
  const assignee = assignedAgentId
    ? eligible.find((m) => m.user_id === assignedAgentId)
    : undefined;
  const recipients: string[] = assignee ? [assignee.user_id] : [];
  for (const m of eligible) {
    if (
      (m.account_role === 'owner' || m.account_role === 'admin') &&
      !recipients.includes(m.user_id)
    ) {
      recipients.push(m.user_id);
    }
  }
  return recipients.filter((id) => id !== excludeUserId);
}

/** Rows older than this are marked delivered without a live event. */
export const FLUSH_MAX_AGE_MS = 10 * 60 * 1000;

const MESSAGE_TYPES = ['new_message', 'new_conversation'] as const;

/**
 * Notify the team that a lead wrote in. A recipient who still has an
 * unread notification for this conversation gets it refreshed with the
 * latest message (and moved to the top) rather than a new row per
 * message. Best-effort: never throws.
 */
export async function notifyInboundMessage(
  db: DataClient,
  args: {
    accountId: string;
    conversationId: string;
    contactId: string;
    contactName: string | null;
    message: NotifiableMessage;
    isNewConversation: boolean;
  }
): Promise<void> {
  try {
    // Read now, not from the caller's snapshot: the assignee may have
    // changed since the conversation was loaded.
    const { data: conv } = await db
      .from('conversations')
      .select('assigned_agent_id')
      .eq('id', args.conversationId)
      .maybeSingle();
    const { data: members } = await db
      .from('profiles')
      .select('user_id, account_role')
      .eq('account_id', args.accountId);
    const recipients = inboundRecipients(
      (members ?? []) as TeamMember[],
      (conv as { assigned_agent_id?: string | null } | null)?.assigned_agent_id
    );
    if (recipients.length === 0) return;

    const { title, body } = buildNotificationContent(
      args.message,
      args.contactName
    );
    const now = new Date().toISOString();

    for (const userId of recipients) {
      const { data: refreshed, error } = await db
        .from('notifications')
        .update({ title, body, created_at: now, delivered_at: null })
        .eq('user_id', userId)
        .eq('conversation_id', args.conversationId)
        .in('type', MESSAGE_TYPES)
        .is('read_at', null)
        .select('id');
      if (error) {
        console.error('[notifications] refresh failed:', error.message);
        continue;
      }
      if (refreshed && refreshed.length > 0) continue;

      const { error: insertError } = await db.from('notifications').insert({
        account_id: args.accountId,
        user_id: userId,
        type: args.isNewConversation ? 'new_conversation' : 'new_message',
        conversation_id: args.conversationId,
        contact_id: args.contactId,
        actor_user_id: null,
        title,
        body,
      });
      if (insertError) {
        console.error('[notifications] insert failed:', insertError.message);
      }
    }
  } catch (err) {
    console.error('[notifications] notifyInboundMessage failed:', err);
  }
}

/**
 * Claim every undelivered notification (of one account, or all) and
 * publish each to its recipient. The claim is a single conditional
 * UPDATE, so two concurrent flushes never publish the same row twice.
 *
 * Every event is sent as an INSERT, including a refreshed row:
 * subscribers treat it as "this notification is new or newly
 * relevant" and upsert by id. Best-effort: never throws.
 */
export async function flushNotifications(
  db: DataClient,
  accountId?: string
): Promise<number> {
  try {
    let claim = db
      .from('notifications')
      .update({ delivered_at: new Date().toISOString() })
      .is('delivered_at', null);
    if (accountId) claim = claim.eq('account_id', accountId);
    const { data, error } = await claim.select('*');
    if (error) {
      console.error('[notifications] flush failed:', error.message);
      return 0;
    }
    const rows = freshRows((data ?? []) as Notification[], Date.now());
    await Promise.all([
      ...rows.map((row) =>
        publishNotificationEvent(row.user_id, {
          eventType: 'INSERT',
          new: row,
          old: {},
        })
      ),
      // Phones and closed tabs: Web Push (see web-push.ts).
      pushNotifications(db, rows),
    ]);
    return rows.length;
  } catch (err) {
    console.error('[notifications] flush failed:', err);
    return 0;
  }
}

/** Drop rows too old to announce (e.g. a backlog after an outage). */
export function freshRows<T extends { created_at: string }>(
  rows: readonly T[],
  now: number
): T[] {
  return rows.filter((row) => {
    const at = Date.parse(row.created_at);
    return Number.isFinite(at) && now - at <= FLUSH_MAX_AGE_MS;
  });
}
