// ============================================================
// GET /api/auth/session — who is signed in, for client components.
//
// The session cookies are httpOnly, so the browser asks here instead
// of reading them. Answers `{ user }` (null when signed out). A
// route handler may write cookies, so an expired access token is
// refreshed here too and the new cookies ride on this response.
// ============================================================

import { NextResponse } from 'next/server';
import { getSession } from '@/server/platform/auth';
import type { SessionUser } from '@/lib/auth/session-user';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  const user: SessionUser | null = session
    ? {
        id: session.user.id,
        email: session.user.email,
        emailVerified: session.user.emailVerified,
        name: session.user.name,
      }
    : null;
  return NextResponse.json(
    { user },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
