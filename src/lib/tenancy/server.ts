import 'server-only';

import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { createServerDataClient } from '@/lib/data/server';
import { getSession } from '@/server/platform/auth';
import { hostFromHeaders, resolveHostTenant } from './host';
import { resolveTenantAccess, type TenantAccess } from './access';

/**
 * Tenant context for server components and route handlers.
 *
 *   const tenant = await requireTenant();   // 404s on a foreign subdomain
 *
 * Identity comes from the current session (Supabase today; swap the two
 * lookups below for the Cognito session + withTenant() when the auth
 * module lands — the rules live in ./access.ts and don't change).
 */

export function tenantRootDomain(): string | undefined {
  return process.env.TENANT_ROOT_DOMAIN || undefined;
}

export async function getTenantAccess(): Promise<TenantAccess> {
  const host = hostFromHeaders(await headers());
  const supabase = await createServerDataClient();

  return resolveTenantAccess(
    host,
    {
      async getMembership() {
        const session = await getSession();
        const user = session?.user;
        if (!user) return null;
        const { data } = await supabase
          .from('profiles')
          .select('account_id')
          .eq('user_id', user.id)
          .maybeSingle();
        return {
          userId: user.id,
          accountId: (data?.account_id as string | undefined) ?? null,
        };
      },
      async findAccountIdBySlug(slug) {
        // RLS (accounts_select) only returns the caller's own account.
        const { data } = await supabase
          .from('accounts')
          .select('id')
          .eq('slug', slug)
          .maybeSingle();
        return (data?.id as string | undefined) ?? null;
      },
    },
    { rootDomain: tenantRootDomain() }
  );
}

/**
 * Like getTenantAccess, but ends the request instead of returning a
 * failure: signed out → /login, wrong or unknown coach → 404.
 */
export async function requireTenant(): Promise<
  Extract<TenantAccess, { status: 'ok' }>
> {
  const access = await getTenantAccess();
  if (access.status === 'unauthenticated') redirect('/login');
  if (access.status === 'not_found') notFound();
  return access;
}

/**
 * For layouts: on a coach subdomain, 404 unless the signed-in user is a
 * member of that coach's account. On the root host it does nothing (no
 * extra queries), and signing in stays middleware's job.
 */
export async function enforceTenantHost(): Promise<void> {
  const host = hostFromHeaders(await headers());
  if (
    resolveHostTenant(host, { rootDomain: tenantRootDomain() }).kind !==
    'tenant'
  ) {
    return;
  }
  const access = await getTenantAccess();
  if (access.status === 'not_found') notFound();
}
