import { query, uuid } from '@/server/platform/db';

/**
 * Who should receive an account-level event: every member of the
 * account. Membership is `profiles.account_id` (migration 017), and
 * `profiles.user_id` is the member's Cognito `sub` (auth.users.id on
 * AWS, see db/bootstrap), which is what their channels are named by.
 *
 * Looked up as system work (no tenant): the caller has already decided
 * which account the event belongs to. Cached briefly because a busy
 * webhook publishes several events per inbound message; a new member
 * starts receiving events within CACHE_TTL_MS.
 */
export const MEMBERS_CACHE_TTL_MS = 30_000;

type Lookup = (accountId: string) => Promise<string[]>;

const defaultLookup: Lookup = async (accountId) => {
  const rows = await query<{ user_id: string }>(
    'SELECT user_id FROM profiles WHERE account_id = :account_id',
    { account_id: uuid(accountId) }
  );
  return rows.map((r) => r.user_id);
};

let lookup: Lookup = defaultLookup;
const cache = new Map<string, { subs: string[]; expires: number }>();

export async function accountMemberSubs(
  accountId: string,
  now: number = Date.now()
): Promise<string[]> {
  const hit = cache.get(accountId);
  if (hit && hit.expires > now) return hit.subs;
  const subs = await lookup(accountId);
  cache.set(accountId, { subs, expires: now + MEMBERS_CACHE_TTL_MS });
  return subs;
}

/** Drop the cached members of one account (e.g. after a member is removed). */
export function forgetAccountMembers(accountId?: string): void {
  if (accountId) cache.delete(accountId);
  else cache.clear();
}

/** For tests: replace the membership lookup. */
export function setMemberLookupForTests(fn?: Lookup): void {
  lookup = fn ?? defaultLookup;
  cache.clear();
}

/**
 * Who should receive an event about one conversation: the account's
 * owners and admins, plus the member it is assigned to. Agents only see
 * conversations assigned to them (migration 065), so they must not be
 * sent the others' rows or messages either.
 *
 * Not cached: assignment changes often and must take effect at once.
 */
type AudienceLookup = (accountId: string, conversationId: string) => Promise<string[]>;

const audienceSql = (leadsOnly: boolean) => `SELECT p.user_id
       FROM profiles p
      WHERE p.account_id = :account_id
        AND (
          p.account_role IN ('owner', 'admin')
          OR p.user_id = (
            SELECT c.assigned_agent_id
              FROM conversations c
             WHERE c.id = :conversation_id
               AND c.account_id = :account_id
          )
        )${leadsOnly ? ' AND NOT conversation_hidden(:conversation_id)' : ''}`;

const defaultAudienceLookup: AudienceLookup = async (accountId, conversationId) => {
  const params = { account_id: uuid(accountId), conversation_id: uuid(conversationId) };
  let rows: { user_id: string }[];
  try {
    // A chat hidden by leads-only mode (migration 081) goes to nobody.
    rows = await query<{ user_id: string }>(audienceSql(true), params);
  } catch (err) {
    // Before migration 081 has run there is no such mode.
    if (!/conversation_hidden.*does not exist/i.test(err instanceof Error ? err.message : '')) throw err;
    rows = await query<{ user_id: string }>(audienceSql(false), params);
  }
  return rows.map((r) => r.user_id);
};

let audienceLookup: AudienceLookup = defaultAudienceLookup;

export function conversationAudienceSubs(
  accountId: string,
  conversationId: string
): Promise<string[]> {
  return audienceLookup(accountId, conversationId);
}

/** For tests: replace the conversation audience lookup. */
export function setConversationAudienceLookupForTests(fn?: AudienceLookup): void {
  audienceLookup = fn ?? defaultAudienceLookup;
}
