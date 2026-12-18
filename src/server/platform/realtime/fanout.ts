import {
  isRealtimeConfigured,
  publishToUsers,
  type PublishResult,
} from './events-api';
import { accountMemberSubs } from './members';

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
