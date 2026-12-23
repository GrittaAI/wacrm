import { NextResponse, type NextRequest } from 'next/server'
import { refreshProxySession } from '@/server/platform/auth'
import { ensureAppSecrets } from '@/server/platform/secrets'

/**
 * Request gate: keeps the Cognito session fresh and protects routes.
 *
 * Kept as one self-contained step (`authGuard`) so other per-request
 * steps (e.g. subdomain tenant resolution) can run before or after it
 * in `middleware` without touching the auth logic.
 */
export async function middleware(request: NextRequest) {
  // App secrets (ENCRYPTION_KEY, cron and webhook secrets) are loaded
  // into process.env on the first request that can reach Secrets
  // Manager; a resolved promise after that. Never throws.
  await ensureAppSecrets()
  return authGuard(request)
}

/** Every top-level route under src/app/(dashboard)/ belongs here —
 *  middleware.test.ts reads that directory and fails on a missing one. */
export const PROTECTED_PATHS = ['/dashboard', '/inbox', '/contacts', '/boards', '/enquiries', '/clients', '/check-ins', '/pipelines', '/broadcasts', '/automations', '/flows', '/agents', '/notifications', '/settings']

const AUTH_PAGES = ['/login', '/signup', '/forgot-password']

export async function authGuard(request: NextRequest): Promise<NextResponse> {
  // Verifies the token cookies locally and, shortly before the access
  // token expires, exchanges the refresh token for new ones. The new
  // tokens are also written onto `request.cookies`, so the pages and
  // route handlers behind this see the refreshed session.
  const session = await refreshProxySession(request)
  const user = session.user

  // Refreshed (or cleared) cookies must ride on WHATEVER response we
  // return — redirects and JSON included. Otherwise the browser keeps
  // replaying stale tokens and the session wedges (issue #288).
  const withSessionCookies = session.applyCookies
  const { pathname } = request.nextUrl

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (user && AUTH_PAGES.includes(pathname)) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (inviteToken && (pathname === '/login' || pathname === '/signup')) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = '/dashboard'
      url.search = ''
    }
    return withSessionCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  if (!user && PROTECTED_PATHS.some((path) => pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withSessionCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks)
  if (!user && pathname.startsWith('/api/whatsapp/') && !pathname.includes('/webhook')) {
    return withSessionCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  // Created after refreshProxySession() so the forwarded request
  // carries any refreshed token cookies.
  return withSessionCookies(NextResponse.next({ request }))
}

export const config = {
  // The session check uses the AWS SDK and node:crypto (via
  // aws-jwt-verify), so run on Node.js rather than the edge runtime.
  runtime: 'nodejs',
  matcher: [
    // sw.js and the app manifest are public and must load fast on every
    // app open, so they skip the session check.
    '/((?!_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
