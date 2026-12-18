import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  class AuthError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    AuthError,
    signIn: vi.fn(),
    signUp: vi.fn(),
    confirmSignUp: vi.fn(),
    signOut: vi.fn(),
    confirmForgotPassword: vi.fn(),
  };
});

vi.mock('@/server/platform/auth', () => ({
  AuthError: h.AuthError,
  signIn: h.signIn,
  signUp: h.signUp,
  confirmSignUp: h.confirmSignUp,
  signOut: h.signOut,
  confirmForgotPassword: h.confirmForgotPassword,
  changePassword: vi.fn(),
  confirmEmailChange: vi.fn(),
  forgotPassword: vi.fn(),
  requestEmailChange: vi.fn(),
  resendSignUpCode: vi.fn(),
}));

const actions = await import('./actions');

const USER = { id: 'sub-1', email: 'a@b.co', emailVerified: true, name: null };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('auth server actions', () => {
  it('returns the user on a successful sign-in', async () => {
    h.signIn.mockResolvedValue(USER);
    expect(await actions.signInAction('a@b.co', 'pw')).toEqual({
      ok: true,
      user: USER,
    });
  });

  it('answers a failure code instead of throwing', async () => {
    h.signIn.mockRejectedValue(new h.AuthError('invalid_credentials'));
    expect(await actions.signInAction('a@b.co', 'bad')).toEqual({
      ok: false,
      code: 'invalid_credentials',
    });
  });

  it('hides unexpected errors behind "unknown"', async () => {
    h.signUp.mockRejectedValue(new Error('db connection string leaked'));
    const res = await actions.signUpAction({ email: 'a@b.co', password: 'pw' });
    expect(res).toEqual({ ok: false, code: 'unknown' });
  });

  it('confirms the sign-up code and signs in when the password is known', async () => {
    h.confirmSignUp.mockResolvedValue(undefined);
    h.signIn.mockResolvedValue(USER);
    expect(await actions.confirmSignUpAction('a@b.co', '123456', 'pw')).toEqual(
      {
        ok: true,
        signedIn: true,
      }
    );
    expect(await actions.confirmSignUpAction('a@b.co', '123456')).toEqual({
      ok: true,
      signedIn: false,
    });
    expect(h.signIn).toHaveBeenCalledOnce();
  });

  it('signs in with the new password after a reset', async () => {
    h.confirmForgotPassword.mockResolvedValue(undefined);
    h.signIn.mockResolvedValue(USER);
    expect(
      await actions.resetPasswordAction('a@b.co', '1', 'NewPassw0rd')
    ).toEqual({
      ok: true,
    });
    expect(h.signIn).toHaveBeenLastCalledWith('a@b.co', 'NewPassw0rd');
  });

  it('coerces non-string input from the client', async () => {
    h.signIn.mockResolvedValue(USER);
    await actions.signInAction(
      42 as unknown as string,
      null as unknown as string
    );
    expect(h.signIn).toHaveBeenLastCalledWith('', '');
  });

  it('signs out everywhere only when asked explicitly', async () => {
    h.signOut.mockResolvedValue(undefined);
    await actions.signOutAction();
    expect(h.signOut).toHaveBeenLastCalledWith({ everywhere: false });
    await actions.signOutAction({ everywhere: true });
    expect(h.signOut).toHaveBeenLastCalledWith({ everywhere: true });
  });
});

describe('AuthErrors messages', () => {
  it('has an English message for every failure code', async () => {
    const { AUTH_FAILURE_CODES } = await import('./session-user');
    const { default: en } = await import('../../../messages/en.json');
    const messages = (en as { AuthErrors: Record<string, string> }).AuthErrors;
    for (const code of AUTH_FAILURE_CODES) {
      expect(messages[code], code).toBeTruthy();
    }
  });
});
