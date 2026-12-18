import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from './errors';
import { resetVerifiersForTests } from './tokens';
import {
  accessToken,
  idToken,
  now,
  setAuthEnv,
  SUB,
  TEST_JWKS,
} from './test-tokens';

const h = vi.hoisted(() => ({
  refreshAuth: vi.fn(),
  jar: new Map<string, string>(),
  set: vi.fn(),
  setThrows: false,
}));

vi.mock('./cognito', () => ({ refreshAuth: h.refreshAuth }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      h.jar.has(name) ? { name, value: h.jar.get(name) } : undefined,
    set: (name: string, value: string, options: unknown) => {
      if (h.setThrows)
        throw new Error(
          'Cookies can only be modified in a Server Action or Route Handler'
        );
      h.set(name, value, options);
      h.jar.set(name, value);
    },
  }),
}));

const {
  getSession,
  refreshProxySession,
  requireUser,
  resolveSession,
  SESSION_COOKIES,
} = await import('./session');

const AT = SESSION_COOKIES.access;
const IT = SESSION_COOKIES.id;
const RT = SESSION_COOKIES.refresh;

function reader(values: Record<string, string>) {
  return (name: string) => values[name];
}

beforeEach(() => {
  setAuthEnv();
  resetVerifiersForTests(TEST_JWKS);
  h.jar.clear();
  h.setThrows = false;
  h.refreshAuth.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('resolveSession', () => {
  it('returns no session and writes nothing without cookies', async () => {
    expect(await resolveSession(reader({}))).toEqual({
      session: null,
      accessToken: null,
      cookies: [],
    });
  });

  it('accepts valid tokens without calling Cognito', async () => {
    const at = accessToken();
    const r = await resolveSession(
      reader({ [AT]: at, [IT]: idToken(), [RT]: 'rt' })
    );
    expect(r.session?.user.id).toBe(SUB);
    expect(r.accessToken).toBe(at);
    expect(r.cookies).toEqual([]);
    expect(h.refreshAuth).not.toHaveBeenCalled();
  });

  it('refreshes expired tokens and returns httpOnly/Secure/Lax cookie writes', async () => {
    const fresh = { accessToken: accessToken(), idToken: idToken() };
    h.refreshAuth.mockResolvedValue(fresh);
    const r = await resolveSession(
      reader({
        [AT]: accessToken({ exp: now() - 5 }),
        [IT]: idToken({ exp: now() - 5 }),
        [RT]: 'rt',
      })
    );
    expect(h.refreshAuth).toHaveBeenCalledWith('rt');
    expect(r.session?.user.email).toBe('coach@example.com');
    expect(r.accessToken).toBe(fresh.accessToken);
    // No new refresh token on a refresh: that cookie is left alone.
    expect(r.cookies.map((c) => c.name)).toEqual([AT, IT]);
    for (const c of r.cookies) {
      expect(c.options).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
      });
      expect(c.options.maxAge).toBeGreaterThan(3500);
      expect(c.options.maxAge).toBeLessThanOrEqual(3600);
    }
  });

  it('refreshes from the refresh token alone (access cookie already gone)', async () => {
    h.refreshAuth.mockResolvedValue({
      accessToken: accessToken(),
      idToken: idToken(),
    });
    const r = await resolveSession(reader({ [RT]: 'rt' }));
    expect(r.session?.user.id).toBe(SUB);
  });

  it('refreshes early inside the requested window', async () => {
    h.refreshAuth.mockResolvedValue({
      accessToken: accessToken(),
      idToken: idToken(),
    });
    const soon = now() + 60;
    await resolveSession(
      reader({
        [AT]: accessToken({ exp: soon }),
        [IT]: idToken({ exp: soon }),
        [RT]: 'rt',
      }),
      { refreshWithinSeconds: 300 }
    );
    expect(h.refreshAuth).toHaveBeenCalledOnce();
  });

  it('keeps a still-valid session when an early refresh fails transiently', async () => {
    h.refreshAuth.mockRejectedValue(new AuthError('rate_limited'));
    const soon = now() + 60;
    const r = await resolveSession(
      reader({
        [AT]: accessToken({ exp: soon }),
        [IT]: idToken({ exp: soon }),
        [RT]: 'rt',
      }),
      { refreshWithinSeconds: 300 }
    );
    expect(r.session?.user.id).toBe(SUB);
    expect(r.cookies).toEqual([]);
  });

  it('clears every cookie when the refresh token was revoked', async () => {
    h.refreshAuth.mockRejectedValue(new AuthError('invalid_credentials'));
    const r = await resolveSession(
      reader({
        [AT]: accessToken({ exp: now() - 5 }),
        [IT]: idToken(),
        [RT]: 'rt',
      })
    );
    expect(r.session).toBeNull();
    expect(r.cookies.map((c) => [c.name, c.value, c.options.maxAge])).toEqual([
      [AT, '', 0],
      [IT, '', 0],
      [RT, '', 0],
    ]);
  });

  it('clears tampered tokens without trying the refresh token', async () => {
    const r = await resolveSession(
      reader({ [AT]: 'forged.token.value', [IT]: idToken(), [RT]: 'rt' })
    );
    expect(r.session).toBeNull();
    expect(r.cookies).toHaveLength(3);
    expect(h.refreshAuth).not.toHaveBeenCalled();
  });

  it('clears leftover cookies when there is nothing to refresh with', async () => {
    const r = await resolveSession(
      reader({ [AT]: accessToken({ exp: now() - 5 }), [IT]: idToken() })
    );
    expect(r.session).toBeNull();
    expect(r.cookies).toHaveLength(3);
  });

  it('keeps cookies but answers signed-out when Cognito is unreachable', async () => {
    h.refreshAuth.mockRejectedValue(new AuthError('unknown'));
    const r = await resolveSession(
      reader({
        [AT]: accessToken({ exp: now() - 5 }),
        [IT]: idToken(),
        [RT]: 'rt',
      })
    );
    expect(r).toEqual({ session: null, accessToken: null, cookies: [] });
  });

  it('honours AUTH_COOKIE_DOMAIN for shared subdomain sessions', async () => {
    process.env.AUTH_COOKIE_DOMAIN = '.crm.example.com';
    h.refreshAuth.mockRejectedValue(new AuthError('invalid_credentials'));
    const r = await resolveSession(reader({ [RT]: 'rt' }));
    expect(r.cookies[0].options.domain).toBe('.crm.example.com');
  });
});

describe('getSession / requireUser (cookies())', () => {
  it('reads the session from the request cookies', async () => {
    h.jar.set(AT, accessToken());
    h.jar.set(IT, idToken());
    const session = await getSession();
    expect(session?.user.id).toBe(SUB);
    expect(session?.expiresAt).toBeInstanceOf(Date);
    expect((await requireUser()).email).toBe('coach@example.com');
  });

  it('persists refreshed tokens where cookies are writable', async () => {
    h.jar.set(RT, 'rt');
    const fresh = { accessToken: accessToken(), idToken: idToken() };
    h.refreshAuth.mockResolvedValue(fresh);
    await getSession();
    expect(h.set).toHaveBeenCalledWith(
      AT,
      fresh.accessToken,
      expect.anything()
    );
  });

  it('still answers in a server component, where cookies are read-only', async () => {
    h.jar.set(RT, 'rt');
    h.setThrows = true;
    h.refreshAuth.mockResolvedValue({
      accessToken: accessToken(),
      idToken: idToken(),
    });
    expect((await getSession())?.user.id).toBe(SUB);
  });

  it('requireUser throws a 401 UnauthenticatedError when signed out', async () => {
    await expect(requireUser()).rejects.toMatchObject({
      name: 'UnauthenticatedError',
      code: 'unauthenticated',
      status: 401,
    });
  });
});

describe('refreshProxySession', () => {
  function request(cookies: Record<string, string>) {
    const req = new NextRequest('https://app.test/dashboard');
    for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
    return req;
  }

  it('refreshes near expiry, updates the forwarded request and the response', async () => {
    const fresh = { accessToken: accessToken(), idToken: idToken() };
    h.refreshAuth.mockResolvedValue(fresh);
    const soon = now() + 60;
    const req = request({
      [AT]: accessToken({ exp: soon }),
      [IT]: idToken({ exp: soon }),
      [RT]: 'rt',
    });
    const session = await refreshProxySession(req);
    expect(session.user?.id).toBe(SUB);
    expect(req.cookies.get(AT)?.value).toBe(fresh.accessToken);
    const res = session.applyCookies(
      NextResponse.redirect('https://app.test/x')
    );
    expect(res.cookies.get(AT)?.value).toBe(fresh.accessToken);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(res.headers.get('set-cookie')).toMatch(/Secure/i);
    expect(res.headers.get('set-cookie')).toMatch(/SameSite=lax/i);
  });

  it('drops a dead session from the forwarded request', async () => {
    h.refreshAuth.mockRejectedValue(new AuthError('invalid_credentials'));
    const req = request({ [RT]: 'revoked' });
    const session = await refreshProxySession(req);
    expect(session.user).toBeNull();
    expect(req.cookies.has(RT)).toBe(false);
  });

  it('treats misconfiguration as signed out instead of failing every request', async () => {
    delete process.env.COGNITO_USER_POOL_ID;
    resetVerifiersForTests();
    const session = await refreshProxySession(
      request({ [AT]: 'a', [IT]: 'b' })
    );
    expect(session.user).toBeNull();
  });
});
