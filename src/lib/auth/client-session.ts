// ============================================================
// Browser-side session lookup. The session cookies are httpOnly, so
// client code asks GET /api/auth/session instead of reading them.
// Inside the dashboard prefer `useAuth().user`, which does this once
// for the whole tree.
// ============================================================

import type { SessionUser } from './session-user';

/** The signed-in user, or null. Throws when the lookup itself fails. */
export async function fetchSessionUser(): Promise<SessionUser | null> {
  const res = await fetch('/api/auth/session', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(`GET /api/auth/session ${res.status}`);
  const body = (await res.json()) as { user?: SessionUser | null };
  return body.user ?? null;
}
