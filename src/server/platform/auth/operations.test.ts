import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from './errors';
import { resetVerifiersForTests } from './tokens';
import {
  accessToken,
  idToken,
  setAuthEnv,
  SUB,
  TEST_JWKS,
} from './test-tokens';

const h = vi.hoisted(() => ({
  cognito: {
    passwordAuth: vi.fn(),
    refreshAuth: vi.fn(),
    signUpUser: vi.fn(),
    confirmSignUpCode: vi.fn(),
    resendConfirmationCode: vi.fn(),
    sendPasswordResetCode: vi.fn(),
    resetPasswordWithCode: vi.fn(),
    changeUserPassword: vi.fn(),
    updateUserEmail: vi.fn(),
    verifyUserEmail: vi.fn(),
    revokeRefreshToken: vi.fn(),
    globalSignOut: vi.fn(),
  },
  ensureAppUser: vi.fn(),
  jar: new Map<string, { value: string; options?: { maxAge?: number } }>(),
}));

vi.mock('./cognito', () => h.cognito);
vi.mock('./users', () => ({ ensureAppUser: h.ensureAppUser }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      h.jar.has(name) ? { name, value: h.jar.get(name)!.value } : undefined,
    set: (name: string, value: string, options: { maxAge?: number }) => {
      h.jar.set(name, { value, options });
    },
  }),
}));

const ops = await import('./operations');
const { SESSION_COOKIES } = await import('./session');

const signedInJar = () => {
  h.jar.set(SESSION_COOKIES.access, { value: accessToken() });
  h.jar.set(SESSION_COOKIES.id, { value: idToken() });
  h.jar.set(SESSION_COOKIES.refresh, { value: 'rt' });
};

beforeEach(() => {
  setAuthEnv();
  resetVerifiersForTests(TEST_JWKS);
  h.jar.clear();
  for (const fn of Object.values(h.cognito))
    fn.mockReset().mockResolvedValue(undefined);
  h.ensureAppUser.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('signIn', () => {
  it('normalises the email, stores cookies and upserts the app user', async () => {
    h.cognito.passwordAuth.mockResolvedValue({
      accessToken: accessToken(),
      idToken: idToken(),
      refreshToken: 'rt-new',
    });
    const user = await ops.signIn('  Coach@Example.com ', 'Passw0rd!!');
    expect(h.cognito.passwordAuth).toHaveBeenCalledWith(
      'coach@example.com',
      'Passw0rd!!'
    );
    expect(user).toMatchObject({ id: SUB, email: 'coach@example.com' });
    expect(h.ensureAppUser).toHaveBeenCalledWith(user);
    expect(h.jar.get(SESSION_COOKIES.refresh)?.value).toBe('rt-new');
    expect(h.jar.get(SESSION_COOKIES.refresh)?.options?.maxAge).toBe(
      30 * 24 * 60 * 60
    );
    expect(h.jar.has(SESSION_COOKIES.access)).toBe(true);
  });

  it('writes no cookies when the app user cannot be created', async () => {
    h.cognito.passwordAuth.mockResolvedValue({
      accessToken: accessToken(),
      idToken: idToken(),
      refreshToken: 'rt',
    });
    h.ensureAppUser.mockRejectedValue(new Error('db down'));
    await expect(ops.signIn('a@b.co', 'x')).rejects.toThrow('db down');
    expect(h.jar.size).toBe(0);
  });

  it('rejects a malformed email before calling Cognito', async () => {
    await expect(ops.signIn('nope', 'x')).rejects.toMatchObject({
      code: 'invalid_input',
    });
    expect(h.cognito.passwordAuth).not.toHaveBeenCalled();
  });

  it('passes Cognito failures through as AuthError', async () => {
    h.cognito.passwordAuth.mockRejectedValue(
      new AuthError('invalid_credentials')
    );
    await expect(ops.signIn('a@b.co', 'bad')).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });
});

describe('sign-up and password reset', () => {
  it('signs up with a trimmed name', async () => {
    h.cognito.signUpUser.mockResolvedValue({ userId: SUB, confirmed: false });
    await ops.signUp({ email: 'A@B.co', password: 'pw', name: '  Asha ' });
    expect(h.cognito.signUpUser).toHaveBeenCalledWith({
      email: 'a@b.co',
      password: 'pw',
      name: 'Asha',
    });
  });

  it('checks the code shape before calling Cognito', async () => {
    await expect(ops.confirmSignUp('a@b.co', 'abc')).rejects.toMatchObject({
      code: 'invalid_code',
    });
    await ops.confirmSignUp('a@b.co', ' 123456 ');
    expect(h.cognito.confirmSignUpCode).toHaveBeenCalledWith(
      'a@b.co',
      '123456'
    );
  });

  it('forgot / confirm forgot password', async () => {
    await ops.forgotPassword('A@b.co');
    expect(h.cognito.sendPasswordResetCode).toHaveBeenCalledWith('a@b.co');
    await ops.confirmForgotPassword('a@b.co', '654321', 'NewPassw0rd');
    expect(h.cognito.resetPasswordWithCode).toHaveBeenCalledWith(
      'a@b.co',
      '654321',
      'NewPassw0rd'
    );
  });
});

describe('signOut', () => {
  it('revokes this browser’s refresh token and clears the cookies', async () => {
    signedInJar();
    await ops.signOut();
    expect(h.cognito.revokeRefreshToken).toHaveBeenCalledWith('rt');
    expect(h.cognito.globalSignOut).not.toHaveBeenCalled();
    for (const name of Object.values(SESSION_COOKIES)) {
      expect(h.jar.get(name)).toMatchObject({
        value: '',
        options: { maxAge: 0 },
      });
    }
  });

  it('clears the cookies even if the revoke fails', async () => {
    signedInJar();
    h.cognito.revokeRefreshToken.mockRejectedValue(new AuthError('unknown'));
    await ops.signOut();
    expect(h.jar.get(SESSION_COOKIES.access)?.value).toBe('');
  });

  it('signs out everywhere with the access token', async () => {
    signedInJar();
    const at = h.jar.get(SESSION_COOKIES.access)!.value;
    await ops.signOut({ everywhere: true });
    expect(h.cognito.globalSignOut).toHaveBeenCalledWith(at);
    expect(h.jar.get(SESSION_COOKIES.refresh)?.value).toBe('');
  });

  it('refuses to sign out everywhere without a session', async () => {
    await expect(ops.signOut({ everywhere: true })).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });
});

describe('account changes', () => {
  it('changes the password with the session’s access token', async () => {
    signedInJar();
    const at = h.jar.get(SESSION_COOKIES.access)!.value;
    await ops.changePassword('old', 'NewPassw0rd');
    expect(h.cognito.changeUserPassword).toHaveBeenCalledWith(
      at,
      'old',
      'NewPassw0rd'
    );
  });

  it('confirms an email change, then refreshes and re-syncs the app user', async () => {
    signedInJar();
    const fresh = {
      accessToken: accessToken(),
      idToken: idToken({ email: 'new@example.com' }),
    };
    h.cognito.refreshAuth.mockResolvedValue(fresh);
    const user = await ops.confirmEmailChange('111222');
    expect(h.cognito.verifyUserEmail).toHaveBeenCalled();
    expect(h.cognito.refreshAuth).toHaveBeenCalledWith('rt');
    expect(user.email).toBe('new@example.com');
    expect(h.ensureAppUser).toHaveBeenCalledWith(user);
    expect(h.jar.get(SESSION_COOKIES.id)?.value).toBe(fresh.idToken);
  });

  it('needs a session', async () => {
    await expect(ops.changePassword('a', 'b')).rejects.toMatchObject({
      status: 401,
    });
  });
});
