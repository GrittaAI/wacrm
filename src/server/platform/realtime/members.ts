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
