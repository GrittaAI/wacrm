import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { readAuthConfig } from './config';
import { refreshAuth, type IssuedTokens } from './cognito';
import { UnauthenticatedError } from './errors';
import { verifySessionTokens, type AuthUser } from './tokens';

/**
 * Sessions live in three httpOnly cookies: the access token, the ID
 * token (both short-lived, 1 h) and the refresh token (30 days). The
 * browser never sees a token; every read verifies them locally and an
 * expired pair is exchanged for a fresh one with the refresh token.
 *
 * `resolveSession()` is the pure core: given a way to read cookies it
 * returns the session plus the cookie writes the caller must apply. The
 * Next.js bindings below apply them in their context: the proxy, route
 * handlers / server actions, and server components (which can't write
 * cookies, so they rely on the proxy having refreshed first).
 */

export const SESSION_COOKIES = {
  access: 'wacrm_at',
  id: 'wacrm_it',
  refresh: 'wacrm_rt',
} as const;

/** Cognito's refresh token validity for the web client (infra: 30 days). */
const REFRESH_TOKEN_MAX_AGE_S = 30 * 24 * 60 * 60;

/** The proxy refreshes this long before expiry so pages never see a dead token. */
const PROXY_REFRESH_WINDOW_S = 5 * 60;

export interface Session {
  user: AuthUser;
  /** When the current access token expires (it is refreshed before then). */
  expiresAt: Date;
}

export interface CookieOptions {
  httpOnly: true;
  secure: true;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
  domain?: string;
}

export interface SessionCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

function cookieOptions(maxAge: number): CookieOptions {
  const { cookieDomain } = readAuthConfig();
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(0, Math.floor(maxAge)),
    ...(cookieDomain ? { domain: cookieDomain } : {}),
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Cookie writes that store freshly issued tokens. */
export function tokenCookies(
  tokens: IssuedTokens,
  expiresAt: number
): SessionCookie[] {
  const ttl = expiresAt - nowSeconds();
  const out: SessionCookie[] = [
    {
      name: SESSION_COOKIES.access,
      value: tokens.accessToken,
      options: cookieOptions(ttl),
    },
    {
      name: SESSION_COOKIES.id,
      value: tokens.idToken,
      options: cookieOptions(ttl),
    },
  ];
  // A refresh answers without a new refresh token (unless rotation is
  // on): keep the existing cookie and its original expiry.
  if (tokens.refreshToken) {
    out.push({
      name: SESSION_COOKIES.refresh,
      value: tokens.refreshToken,
      options: cookieOptions(REFRESH_TOKEN_MAX_AGE_S),
    });
  }
  return out;
}

/** Cookie writes that end the session in this browser. */
export function clearedCookies(): SessionCookie[] {
  return Object.values(SESSION_COOKIES).map((name) => ({
    name,
    value: '',
    options: cookieOptions(0),
  }));
}

export interface ResolvedSession {
  session: Session | null;
  /** Verified access token, for Cognito calls made on the user's behalf. */
  accessToken: string | null;
  /** Cookie writes to apply (refreshed tokens, or clearing a dead session). */
  cookies: SessionCookie[];
}

export interface ResolveOptions {
  /** Refresh when the access token expires within this many seconds. */
  refreshWithinSeconds?: number;
  /** Refresh even if the tokens are still valid (after an attribute change). */
  forceRefresh?: boolean;
}

const NONE: ResolvedSession = { session: null, accessToken: null, cookies: [] };

export async function resolveSession(
  read: (name: string) => string | undefined,
  opts: ResolveOptions = {}
): Promise<ResolvedSession> {
  const accessToken = read(SESSION_COOKIES.access);
  const idToken = read(SESSION_COOKIES.id);
  const refreshToken = read(SESSION_COOKIES.refresh);
  const hadAny = Boolean(accessToken || idToken || refreshToken);

  let current: ResolvedSession | null = null;
  if (accessToken && idToken) {
    const verified = await verifySessionTokens(accessToken, idToken);
    if (verified.ok) {
      current = {
        session: {
          user: verified.user,
          expiresAt: new Date(verified.expiresAt * 1000),
        },
        accessToken,
        cookies: [],
      };
      const remaining = verified.expiresAt - nowSeconds();
      const due =
        opts.forceRefresh || remaining <= (opts.refreshWithinSeconds ?? 0);
      if (!due || !refreshToken) return current;
    } else if (verified.reason === 'invalid') {
      // Tampered or foreign tokens: don't even try the refresh token
      // that came with them.
      return { ...NONE, cookies: clearedCookies() };
    } else if (verified.reason === 'unavailable') {
      return NONE;
    }
  }

  if (!refreshToken) {
    return hadAny ? { ...NONE, cookies: clearedCookies() } : NONE;
  }

  let tokens: IssuedTokens;
  try {
    tokens = await refreshAuth(refreshToken);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'invalid_credentials') {
      // Refresh token expired or revoked (signed out elsewhere).
      return { ...NONE, cookies: clearedCookies() };
    }
    // Cognito unreachable or throttled: keep the cookies for next time,
    // and keep a still-valid session if we were only refreshing early.
    console.warn('[auth] session refresh failed:', err);
    return current ?? NONE;
  }

  const verified = await verifySessionTokens(
    tokens.accessToken,
    tokens.idToken
  );
  if (!verified.ok) {
    console.warn('[auth] refreshed tokens failed verification:', verified);
    return current ?? NONE;
  }
  return {
    session: {
      user: verified.user,
      expiresAt: new Date(verified.expiresAt * 1000),
    },
    accessToken: tokens.accessToken,
    cookies: tokenCookies(tokens, verified.expiresAt),
  };
}

// ---------------------------------------------------------------
// Next.js bindings
// ---------------------------------------------------------------

type CookieStore = Awaited<ReturnType<typeof cookies>>;

/**
 * Apply writes through `cookies()`. Allowed in route handlers and server
 * actions; server components throw on `set`, which is fine to ignore:
 * the proxy refreshes before a page renders, so a refresh here is rare
 * and simply happens again on the next request.
 */
function persist(store: CookieStore, writes: SessionCookie[]) {
  for (const { name, value, options } of writes) {
    try {
      store.set(name, value, options);
    } catch {
      return;
    }
  }
}

/** Write session cookies; for server actions and route handlers only. */
export async function writeSessionCookies(writes: SessionCookie[]) {
  const store = await cookies();
  for (const { name, value, options } of writes) {
    store.set(name, value, options);
  }
}

async function resolveFromCookies(opts?: ResolveOptions) {
  const store = await cookies();
  const resolved = await resolveSession((name) => store.get(name)?.value, opts);
  persist(store, resolved.cookies);
  return resolved;
}

/**
 * The signed-in user's session, or null. For server components, route
 * handlers and server actions. Tokens are verified on every call.
 */
export async function getSession(): Promise<Session | null> {
  return (await resolveFromCookies()).session;
}

/** The signed-in user; throws `UnauthenticatedError` (status 401) if none. */
export async function requireUser(): Promise<AuthUser> {
  const session = await getSession();
  if (!session) throw new UnauthenticatedError();
  return session.user;
}

/** Session plus a valid access token, for Cognito calls on the user's behalf. */
export async function requireAccessToken(
  opts?: ResolveOptions
): Promise<{ user: AuthUser; accessToken: string }> {
  const { session, accessToken } = await resolveFromCookies(opts);
  if (!session || !accessToken) throw new UnauthenticatedError();
  return { user: session.user, accessToken };
}

export interface ProxySession {
  user: AuthUser | null;
  /**
   * Copy the refreshed (or cleared) cookies onto a response the proxy
   * returns, including redirects; otherwise the browser keeps replaying
   * stale tokens.
   */
  applyCookies<T extends NextResponse>(response: T): T;
}

/**
 * Proxy step: verify the session and refresh it shortly before expiry.
 * Refreshed tokens are also written onto `request.cookies`, so create the
 * pass-through response with `NextResponse.next({ request })` *after*
 * calling this and the page renders with the new tokens.
 */
export async function refreshProxySession(
  request: NextRequest
): Promise<ProxySession> {
  let resolved: ResolvedSession;
  try {
    resolved = await resolveSession(
      (name) => request.cookies.get(name)?.value,
      { refreshWithinSeconds: PROXY_REFRESH_WINDOW_S }
    );
  } catch (err) {
    // Misconfiguration must not take every page down with a 500; treat
    // it as signed out and log loudly.
    console.error('[auth] proxy session check failed:', err);
    resolved = NONE;
  }
  for (const { name, value, options } of resolved.cookies) {
    if (options.maxAge === 0) request.cookies.delete(name);
    else request.cookies.set(name, value);
  }
  return {
    user: resolved.session?.user ?? null,
    applyCookies(response) {
      for (const { name, value, options } of resolved.cookies) {
        response.cookies.set(name, value, options);
      }
      return response;
    },
  };
}
