import 'server-only';

/**
 * Realtime module: server-published live updates over AppSync Events.
 *
 *   publish([{ sub, topic, payload }])           to `/user/<sub>/<topic>`
 *   publishToUser(sub, topic, payloads)          one user
 *   publishToAccount(accountId, topic, payloads) every member of an account
 *   publishToConversation(accountId, conversationId, topic, payloads)
 *                                                owners, admins and the assignee
 *
 * Browsers subscribe with their Cognito token and may only read their own
 * `/user/<sub>/…` channels (see infra USER_CHANNEL_HANDLERS), so the
 * server addresses users and fans account-level events out to members.
 *
 * Everything is a no-op while EVENTS_HTTP_DOMAIN is unset. Check
 * `isRealtimeConfigured()` only to skip extra work (a query) done just
 * to build a payload.
 */
export {
  isRealtimeConfigured,
  MAX_EVENTS_PER_REQUEST,
  publish,
  userChannel,
} from './events-api';
export type { PublishResult, RealtimeEvent } from './events-api';
export { publishToAccount, publishToConversation, publishToUser } from './fanout';
export { forgetAccountMembers } from './members';
