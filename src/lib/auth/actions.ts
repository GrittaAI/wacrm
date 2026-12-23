'use server';

// ============================================================
// Server actions behind the auth UI (login, signup, password reset,
// settings). Each wraps one flow of the auth platform module and
// answers `{ ok: true, … }` or `{ ok: false, code }` instead of
// throwing: Next.js masks thrown errors from server actions in
// production, and the UI needs the code to pick a message
// (`AuthErrors.<code>`).
//
// The cookies are written by the platform module; a client that gets
// `ok: true` from a sign-in should navigate with a full page load so the
// proxy sees the new session (see /login).
// ============================================================

import {
  AuthError,
  changePassword,
  confirmEmailChange,
  confirmForgotPassword,
  confirmSignUp,
  forgotPassword,
  requestEmailChange,
  resendSignUpCode,
  signIn,
  signOut,
  signUp,
} from '@/server/platform/auth';
import type { AuthActionResult, SessionUser } from './session-user';
import { logAuditEvent } from '@/lib/audit/log-event';

async function run<T extends object>(
  label: string,
  fn: () => Promise<T>
): Promise<AuthActionResult<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.code === 'unknown') console.error(`[auth] ${label}:`, err);
      return { ok: false, code: err.code };
    }
    console.error(`[auth] ${label}:`, err);
    return { ok: false, code: 'unknown' };
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function signInAction(
  email: string,
  password: string
): Promise<AuthActionResult<{ user: SessionUser }>> {
  return run('sign in', async () => {
    const user = await signIn(str(email), str(password));
    await logAuditEvent({ userId: user.id, action: 'signed_in', category: 'security' });
    return { user };
  });
}

/**
 * Register. Cognito emails a code; the UI then calls
 * `confirmSignUpAction` with it (and the password, to sign straight in).
 */
export async function signUpAction(input: {
  email: string;
  password: string;
  name?: string;
}): Promise<AuthActionResult<{ confirmed: boolean }>> {
  return run('sign up', async () => {
    const { confirmed } = await signUp({
      email: str(input?.email),
      password: str(input?.password),
      name: str(input?.name),
    });
    return { confirmed };
  });
}

/**
 * Confirm the emailed sign-up code. With `password`, also sign in, so a
 * new user lands in the app without typing it again.
 */
export async function confirmSignUpAction(
  email: string,
  code: string,
  password?: string
): Promise<AuthActionResult<{ signedIn: boolean }>> {
  return run('confirm sign up', async () => {
    await confirmSignUp(str(email), str(code));
    if (!password) return { signedIn: false };
    await signIn(str(email), str(password));
    return { signedIn: true };
  });
}

export async function resendSignUpCodeAction(
  email: string
): Promise<AuthActionResult> {
  return run('resend code', () =>
    resendSignUpCode(str(email)).then(() => ({}))
  );
}

export async function forgotPasswordAction(
  email: string
): Promise<AuthActionResult> {
  return run('forgot password', () =>
    forgotPassword(str(email)).then(() => ({}))
  );
}

/** Set a new password with the emailed code, then sign in with it. */
export async function resetPasswordAction(
  email: string,
  code: string,
  newPassword: string
): Promise<AuthActionResult> {
  return run('reset password', async () => {
    await confirmForgotPassword(str(email), str(code), str(newPassword));
    await signIn(str(email), str(newPassword));
    return {};
  });
}

/** Sign out this browser, or every device with `everywhere`. */
export async function signOutAction(
  opts: { everywhere?: boolean } = {}
): Promise<AuthActionResult> {
  return run('sign out', () =>
    signOut({ everywhere: opts?.everywhere === true }).then(() => ({}))
  );
}

export async function changePasswordAction(
  currentPassword: string,
  newPassword: string
): Promise<AuthActionResult> {
  return run('change password', () =>
    changePassword(str(currentPassword), str(newPassword)).then(() => ({}))
  );
}

/** Start an email change; Cognito emails a code to the new address. */
export async function requestEmailChangeAction(
  newEmail: string
): Promise<AuthActionResult> {
  return run('request email change', () =>
    requestEmailChange(str(newEmail)).then(() => ({}))
  );
}

export async function confirmEmailChangeAction(
  code: string
): Promise<AuthActionResult<{ user: SessionUser }>> {
  return run('confirm email change', async () => ({
    user: await confirmEmailChange(str(code)),
  }));
}
