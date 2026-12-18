import {
  changeUserPassword,
  confirmSignUpCode,
  globalSignOut,
  passwordAuth,
  resendConfirmationCode,
  resetPasswordWithCode,
  revokeRefreshToken,
  sendPasswordResetCode,
  signUpUser,
  updateUserEmail,
  verifyUserEmail,
} from './cognito';
import { AuthError } from './errors';
import {
  clearedCookies,
  requireAccessToken,
  SESSION_COOKIES,
  tokenCookies,
  writeSessionCookies,
} from './session';
import { verifySessionTokens, type AuthUser } from './tokens';
import { ensureAppUser } from './users';
import { cookies } from 'next/headers';

/**
 * What the auth UI does: sign up, confirm, sign in/out, reset or change
 * the password, change the email. Each writes the session cookies itself,
 * so call them from server actions or route handlers (not from server
 * components, which can't set cookies).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Usernames are emails; Cognito compares them case-insensitively anyway. */
function normalizeEmail(email: string): string {
  const value = email.trim().toLowerCase();
  if (!EMAIL_RE.test(value))
    throw new AuthError('invalid_input', 'Invalid email');
  return value;
}

function requireCode(code: string): string {
  const value = code.trim();
  if (!/^\d{4,10}$/.test(value)) {
    throw new AuthError('invalid_code', 'Invalid code');
  }
  return value;
}

export interface SignUpInput {
  email: string;
  password: string;
  /** Stored as the Cognito `name` attribute and the profile's full name. */
  name?: string;
}

/**
 * Register a user. Cognito emails a verification code; the user is not
 * signed in until `confirmSignUp()` and `signIn()`.
 */
export async function signUp(
  input: SignUpInput
): Promise<{ userId: string; confirmed: boolean }> {
  return signUpUser({
    email: normalizeEmail(input.email),
    password: input.password,
    name: input.name?.trim() || undefined,
  });
}

export async function confirmSignUp(email: string, code: string) {
  await confirmSignUpCode(normalizeEmail(email), requireCode(code));
}

export async function resendSignUpCode(email: string) {
  await resendConfirmationCode(normalizeEmail(email));
}

/**
 * Check the password, store the session cookies and make sure the app
 * user row exists (first sign-in bootstraps the account).
 */
export async function signIn(
  email: string,
  password: string
): Promise<AuthUser> {
  const tokens = await passwordAuth(normalizeEmail(email), password);
  const verified = await verifySessionTokens(
    tokens.accessToken,
    tokens.idToken
  );
  if (!verified.ok) {
    throw new AuthError(
      'unknown',
      `Issued tokens failed verification (${verified.reason})`
    );
  }
  await ensureAppUser(verified.user);
  await writeSessionCookies(tokenCookies(tokens, verified.expiresAt));
  return verified.user;
}

/**
 * End the session. By default only this browser's refresh token is
 * revoked; `everywhere` signs the user out on every device. Cookies are
 * cleared either way.
 */
export async function signOut(opts: { everywhere?: boolean } = {}) {
  if (opts.everywhere) {
    // Needs a live access token; let failures surface so the UI can say
    // the other devices are still signed in.
    const { accessToken } = await requireAccessToken();
    await globalSignOut(accessToken);
  } else {
    const refreshToken = (await cookies()).get(SESSION_COOKIES.refresh)?.value;
    if (refreshToken) {
      await revokeRefreshToken(refreshToken).catch((err) => {
        // The cookies go regardless; a token we failed to revoke still
        // expires on its own.
        console.warn('[auth] refresh token revoke failed:', err);
      });
    }
  }
  await writeSessionCookies(clearedCookies());
}

/** Email a password reset code. Silent for unknown emails. */
export async function forgotPassword(email: string) {
  await sendPasswordResetCode(normalizeEmail(email));
}

/** Set a new password with the emailed code. Does not sign in. */
export async function confirmForgotPassword(
  email: string,
  code: string,
  newPassword: string
) {
  await resetPasswordWithCode(
    normalizeEmail(email),
    requireCode(code),
    newPassword
  );
}

/** Change the signed-in user's password (Cognito checks the current one). */
export async function changePassword(
  currentPassword: string,
  newPassword: string
) {
  const { accessToken } = await requireAccessToken();
  await changeUserPassword(accessToken, currentPassword, newPassword);
}

/** Start an email change: Cognito emails a code to the new address. */
export async function requestEmailChange(newEmail: string) {
  const { accessToken } = await requireAccessToken();
  await updateUserEmail(accessToken, normalizeEmail(newEmail));
}

/**
 * Finish an email change with the emailed code, then refresh the session
 * so the ID token (and auth.users) carry the new address.
 */
export async function confirmEmailChange(code: string): Promise<AuthUser> {
  const { accessToken } = await requireAccessToken();
  await verifyUserEmail(accessToken, requireCode(code));
  return refreshSession();
}

/**
 * Exchange the refresh token for new tokens now, e.g. after a user
 * attribute changed. Ordinary refreshes happen on their own.
 */
export async function refreshSession(): Promise<AuthUser> {
  const { user } = await requireAccessToken({ forceRefresh: true });
  await ensureAppUser(user);
  return user;
}
