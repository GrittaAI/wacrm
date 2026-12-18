// ============================================================
// GET /auth/callback — legacy landing route for links Supabase
// emailed on our behalf (sign-up confirmation, password reset,
// invite, magic link).
//
// Sign-in moved to Cognito, which emails *codes* that are typed into
// /signup and /reset-password, so nothing new links here. Links from
// emails sent before the switch can no longer be exchanged for a
// session; this route turns them into the nearest working step
// instead of a 404:
//
//   - a password-reset link (`next=/reset-password`) → /forgot-password,
//     to request a code;
//   - anything else → /login?error=link_expired|link_invalid, which
//     explains what to do.
//
// `Location` is emitted as a relative path on purpose — see
// `relativeRedirect` for the reverse-proxy reasoning.
// ============================================================

import {
  loginFailurePath,
  parseSupabaseError,
  relativeRedirect,
  safeNextPath,
} from '@/lib/auth/callback';

// Per-request by definition; never prerender.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const next = safeNextPath(searchParams.get('next'));

  if (next === '/reset-password') {
    return relativeRedirect('/forgot-password');
  }
  return relativeRedirect(
    loginFailurePath(parseSupabaseError(searchParams) ?? 'link_invalid')
  );
}
