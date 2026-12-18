import { resolveHostTenant, type ResolveHostOptions } from './host';

/**
 * Decide whether the signed-in user may use the app on this host.
 *
 * Composable on purpose: identity and account lookups are injected, so
 * this works with today's Supabase session and with the Cognito session
 * the auth module is moving to, and is unit-tested without either.
 *
 *   root / unknown host  → the user's own account (single-tenant
 *                          behaviour; self-hosted domains keep working)
 *   <slug> host          → allowed only if the slug's account is the
 *                          user's account; otherwise not_found. A slug
 *                          that doesn't exist and a slug the user isn't
 *                          a member of look the same, so subdomains
 *                          can't be probed for which coaches exist.
 */

export interface TenantMembership {
  userId: string;
  /** Null when the user is signed in but not linked to an account. */
  accountId: string | null;
}

export interface TenantAccessDeps {
  /** The signed-in user and their account; null when signed out. */
  getMembership(): Promise<TenantMembership | null>;
  /**
   * Account id for a slug. Run it as the user (RLS on), so it only ever
   * finds accounts the user belongs to.
   */
  findAccountIdBySlug(slug: string): Promise<string | null>;
}

export type TenantAccess =
  | { status: 'unauthenticated' }
  | { status: 'not_found' }
  | {
      status: 'ok';
      userId: string;
      accountId: string;
      /** Null on the root host. */
      slug: string | null;
    };

export async function resolveTenantAccess(
  host: string | null | undefined,
  deps: TenantAccessDeps,
  opts: ResolveHostOptions = {}
): Promise<TenantAccess> {
  const target = resolveHostTenant(host, opts);
  const member = await deps.getMembership();
  if (!member) return { status: 'unauthenticated' };
  if (!member.accountId) return { status: 'not_found' };

  if (target.kind !== 'tenant') {
    return {
      status: 'ok',
      userId: member.userId,
      accountId: member.accountId,
      slug: null,
    };
  }

  const accountId = await deps.findAccountIdBySlug(target.slug);
  if (!accountId || accountId !== member.accountId) {
    return { status: 'not_found' };
  }
  return {
    status: 'ok',
    userId: member.userId,
    accountId,
    slug: target.slug,
  };
}
