import { describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('@/server/platform/db', async () => {
  const params =
    await vi.importActual<typeof import('../db/params')>('../db/params');
  return { ...params, query: (...args: unknown[]) => query(...args) };
});

const { ensureAppUser } = await import('./users');

describe('ensureAppUser', () => {
  it('upserts auth.users keyed by the Cognito sub', async () => {
    query.mockResolvedValue([]);
    await ensureAppUser({
      id: '22222222-2222-4222-8222-222222222222',
      email: 'coach@example.com',
      emailVerified: true,
      name: 'Asha',
    });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(
      /INSERT INTO auth\.users \(id, email, raw_user_meta_data\)/
    );
    expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE/);
    // An email change is mirrored onto the profile row.
    expect(sql).toMatch(/UPDATE public\.profiles/);
    // Data API reads every `:name` as a parameter: only real ones allowed.
    expect(new Set(sql.match(/(?<!:):[a-z_]+/g))).toEqual(
      new Set([':id', ':email', ':meta'])
    );
    expect(params).toEqual({
      id: { __typed: 'UUID', value: '22222222-2222-4222-8222-222222222222' },
      email: 'coach@example.com',
      meta: { __typed: 'JSON', value: '{"full_name":"Asha"}' },
    });
  });

  it('stores an empty full_name when Cognito has no name', async () => {
    query.mockResolvedValue([]);
    await ensureAppUser({
      id: 'x',
      email: 'e@x.co',
      emailVerified: false,
      name: null,
    });
    expect(query.mock.calls.at(-1)?.[1].meta.value).toBe('{"full_name":""}');
  });
});
