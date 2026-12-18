import {
  ConfirmForgotPasswordCommand,
  InitiateAuthCommand,
  RevokeTokenCommand,
  SignUpCommand,
  type CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  passwordAuth,
  refreshAuth,
  resetCognitoForTests,
  resetPasswordWithCode,
  revokeRefreshToken,
  signUpUser,
} from './cognito';
import { readAuthConfig } from './config';
import { AuthError, toAuthError } from './errors';
import { CLIENT_ID, setAuthEnv } from './test-tokens';

function fakeClient(handler: (cmd: unknown) => unknown) {
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  resetCognitoForTests({ send } as unknown as CognitoIdentityProviderClient);
  return send;
}

function awsError(name: string) {
  return Object.assign(new Error(`${name} happened`), { name });
}

const TOKENS = { AccessToken: 'at', IdToken: 'it', RefreshToken: 'rt' };

beforeEach(() => setAuthEnv());

describe('config', () => {
  it('derives the region from the pool id when AWS_REGION is unset', () => {
    delete process.env.AWS_REGION;
    expect(readAuthConfig().region).toBe('ap-south-1');
  });

  it('fails with a message naming the variables', () => {
    delete process.env.COGNITO_CLIENT_ID;
    expect(() => readAuthConfig()).toThrow(/COGNITO_CLIENT_ID/);
  });
});

describe('passwordAuth', () => {
  it('runs USER_PASSWORD_AUTH against the app client (no secret hash)', async () => {
    const send = fakeClient(() => ({ AuthenticationResult: TOKENS }));
    const tokens = await passwordAuth('a@b.co', 'pw');
    expect(tokens).toEqual({
      accessToken: 'at',
      idToken: 'it',
      refreshToken: 'rt',
    });
    const cmd = send.mock.calls[0][0] as InitiateAuthCommand;
    expect(cmd).toBeInstanceOf(InitiateAuthCommand);
    expect(cmd.input).toEqual({
      ClientId: CLIENT_ID,
      AuthFlow: 'USER_PASSWORD_AUTH',
      AuthParameters: { USERNAME: 'a@b.co', PASSWORD: 'pw' },
    });
  });

  it('maps Cognito exceptions to AuthError codes', async () => {
    fakeClient(() => {
      throw awsError('NotAuthorizedException');
    });
    await expect(passwordAuth('a@b.co', 'bad')).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    fakeClient(() => {
      throw awsError('UserNotConfirmedException');
    });
    await expect(passwordAuth('a@b.co', 'pw')).rejects.toMatchObject({
      code: 'user_not_confirmed',
    });
  });

  it('refuses challenges it cannot complete', async () => {
    fakeClient(() => ({
      ChallengeName: 'NEW_PASSWORD_REQUIRED',
      Session: 's',
    }));
    await expect(passwordAuth('a@b.co', 'pw')).rejects.toMatchObject({
      code: 'new_password_required',
    });
    fakeClient(() => ({ ChallengeName: 'SMS_MFA', Session: 's' }));
    await expect(passwordAuth('a@b.co', 'pw')).rejects.toMatchObject({
      code: 'unknown',
    });
  });
});

describe('refreshAuth', () => {
  it('runs REFRESH_TOKEN_AUTH and tolerates the missing refresh token', async () => {
    const send = fakeClient(() => ({
      AuthenticationResult: { AccessToken: 'at2', IdToken: 'it2' },
    }));
    expect(await refreshAuth('rt')).toEqual({
      accessToken: 'at2',
      idToken: 'it2',
      refreshToken: undefined,
    });
    expect((send.mock.calls[0][0] as InitiateAuthCommand).input).toMatchObject({
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      AuthParameters: { REFRESH_TOKEN: 'rt' },
    });
  });
});

describe('other calls', () => {
  it('signs up with email as username and the name attribute', async () => {
    const send = fakeClient(() => ({ UserSub: 'sub-1', UserConfirmed: false }));
    expect(
      await signUpUser({ email: 'a@b.co', password: 'pw', name: 'Asha' })
    ).toEqual({ userId: 'sub-1', confirmed: false });
    const cmd = send.mock.calls[0][0] as SignUpCommand;
    expect(cmd).toBeInstanceOf(SignUpCommand);
    expect(cmd.input.UserAttributes).toEqual([
      { Name: 'email', Value: 'a@b.co' },
      { Name: 'name', Value: 'Asha' },
    ]);
  });

  it('confirms a forgotten password with the code', async () => {
    const send = fakeClient(() => ({}));
    await resetPasswordWithCode('a@b.co', '123456', 'NewPassw0rd');
    const cmd = send.mock.calls[0][0] as ConfirmForgotPasswordCommand;
    expect(cmd.input).toEqual({
      ClientId: CLIENT_ID,
      Username: 'a@b.co',
      ConfirmationCode: '123456',
      Password: 'NewPassw0rd',
    });
  });

  it('revokes a refresh token for this client', async () => {
    const send = fakeClient(() => ({}));
    await revokeRefreshToken('rt');
    expect(send.mock.calls[0][0]).toBeInstanceOf(RevokeTokenCommand);
  });
});

describe('toAuthError', () => {
  it('never reveals whether an email exists', () => {
    expect(toAuthError(awsError('UserNotFoundException')).code).toBe(
      'invalid_credentials'
    );
  });

  it('maps unknown failures to unknown and keeps the cause', () => {
    const cause = new Error('socket hang up');
    const err = toAuthError(cause);
    expect(err).toBeInstanceOf(AuthError);
    expect(err.code).toBe('unknown');
    expect(err.cause).toBe(cause);
  });

  it('passes AuthErrors through', () => {
    const err = new AuthError('rate_limited');
    expect(toAuthError(err)).toBe(err);
  });
});
