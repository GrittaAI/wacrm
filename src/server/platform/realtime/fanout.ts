import {
  isRealtimeConfigured,
  publishToUsers,
  type PublishResult,
} from './events-api';
import { accountMemberSubs, conversationAudienceSubs } from './members';

/** Publish payloads to one topic of one user. */
export function publishToUser(
  sub: string,
  topic: string,
  payloads: unknown[]
): Promise<PublishResult> {
  return publishToUsers([sub], topic, payloads);
}

/**
 * Publish payloads to one topic of every member of an account. The
 * membership lookup is skipped entirely while realtime isn't configured.
 */
export async function publishToAccount(
  accountId: string,
  topic: string,
  payloads: unknown[]
): Promise<PublishResult> {
  if (!isRealtimeConfigured() || payloads.length === 0) {
    return { published: 0, failed: 0 };
  }
  const subs = await accountMemberSubs(accountId);
  return publishToUsers(subs, topic, payloads);
}

/**
 * Publish payloads about one conversation to the members allowed to see
 * it: owners, admins and its assignee (see conversationAudienceSubs).
 */
export async function publishToConversation(
  accountId: string,
  conversationId: string,
  topic: string,
  payloads: unknown[]
): Promise<PublishResult> {
  if (!isRealtimeConfigured() || payloads.length === 0) {
    return { published: 0, failed: 0 };
  }
  const subs = await conversationAudienceSubs(accountId, conversationId);
  return publishToUsers(subs, topic, payloads);
}
