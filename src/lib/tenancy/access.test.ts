import { describe, expect, it, vi } from 'vitest';

import { resolveTenantAccess, type TenantAccessDeps } from './access';

const USER = 'user-1';
const ACCOUNT = 'account-a';

function deps(
  over: Partial<{
    member: { userId: string; accountId: string | null } | null;
    slugs: Record<string, string>;
  }> = {}
): TenantAccessDeps & {
  findAccountIdBySlug: ReturnType<typeof vi.fn>;
} {
  const member =
    over.member === undefined
      ? { userId: USER, accountId: ACCOUNT }
      : over.member;
  const slugs = over.slugs ?? { 'coach-a': ACCOUNT };
  return {
    getMembership: vi.fn(async () => member),
    findAccountIdBySlug: vi.fn(async (slug: string) => slugs[slug] ?? null),
  };
}

describe('resolveTenantAccess', () => {
  it('lets a member into their coach subdomain', async () => {
    expect(
      await resolveTenantAccess('coach-a.crm.grittaai.com', deps())
    ).toEqual({
      status: 'ok',
      userId: USER,
      accountId: ACCOUNT,
      slug: 'coach-a',
    });
  });

  it('404s another coach’s subdomain', async () => {
    const d = deps({ slugs: { 'coach-a': ACCOUNT, 'coach-b': 'account-b' } });
    expect(await resolveTenantAccess('coach-b.crm.grittaai.com', d)).toEqual({
      status: 'not_found',
    });
  });

  it('404s a slug that does not exist, the same way', async () => {
    expect(
      await resolveTenantAccess('nobody-here.crm.grittaai.com', deps())
    ).toEqual({ status: 'not_found' });
  });

  it('404s a signed-in user with no account on a subdomain', async () => {
    const d = deps({ member: { userId: USER, accountId: null } });
    expect(await resolveTenantAccess('coach-a.crm.grittaai.com', d)).toEqual({
      status: 'not_found',
    });
  });

  it('reports a signed-out visitor without looking up the slug', async () => {
    const d = deps({ member: null });
    expect(await resolveTenantAccess('coach-a.crm.grittaai.com', d)).toEqual({
      status: 'unauthenticated',
    });
    expect(d.findAccountIdBySlug).not.toHaveBeenCalled();
  });

  it.each([
    'crm.grittaai.com',
    'localhost:3000',
    'main.d123.amplifyapp.com',
    'crm.self-hosted.example',
  ])('uses the user’s own account on %s', async (host) => {
    const d = deps();
    expect(await resolveTenantAccess(host, d)).toEqual({
      status: 'ok',
      userId: USER,
      accountId: ACCOUNT,
      slug: null,
    });
    expect(d.findAccountIdBySlug).not.toHaveBeenCalled();
  });

  it('honours a custom root domain', async () => {
    expect(
      await resolveTenantAccess('coach-a.crm.example.org', deps(), {
        rootDomain: 'crm.example.org',
      })
    ).toMatchObject({ status: 'ok', slug: 'coach-a' });
  });
});
