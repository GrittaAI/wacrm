// ============================================================
// Client-safe shapes of the auth layer.
//
// The session itself lives in httpOnly cookies the browser can't read
// (see src/server/platform/auth). Client components learn who is
// signed in from GET /api/auth/session and change it through the
// server actions in ./actions.ts; both speak the types below.
// ============================================================

/** The signed-in user as the browser sees them. `id` is the Cognito sub. */
export interface SessionUser {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/**
 * Why an auth action failed. Mirrors `AuthErrorCode` in
 * src/server/platform/auth/errors.ts (kept separate so client bundles
 * never import the platform module). Each has a message under
 * `AuthErrors.<code>` in messages/*.json.
 */
export type AuthFailureCode =
  | 'invalid_credentials'
  | 'user_not_confirmed'
  | 'user_exists'
  | 'invalid_code'
  | 'expired_code'
  | 'invalid_password'
  | 'invalid_input'
  | 'rate_limited'
  | 'password_reset_required'
  | 'new_password_required'
  | 'unauthenticated'
  | 'unknown';

export const AUTH_FAILURE_CODES: readonly AuthFailureCode[] = [
  'invalid_credentials',
  'user_not_confirmed',
  'user_exists',
  'invalid_code',
  'expired_code',
  'invalid_password',
  'invalid_input',
  'rate_limited',
  'password_reset_required',
  'new_password_required',
  'unauthenticated',
  'unknown',
];

export type AuthActionResult<T = object> =
  ({ ok: true } & T) | { ok: false; code: AuthFailureCode };
