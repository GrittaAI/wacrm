import {
  ChangePasswordCommand,
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  GlobalSignOutCommand,
  InitiateAuthCommand,
  ResendConfirmationCodeCommand,
  RevokeTokenCommand,
  SignUpCommand,
  UpdateUserAttributesCommand,
  VerifyUserAttributeCommand,
  type AuthenticationResultType,
} from '@aws-sdk/client-cognito-identity-provider';
import { readAuthConfig, type AuthConfig } from './config';
import { AuthError, toAuthError } from './errors';

/**
 * Thin wrapper over the Cognito user pool API. Each function is one
 * Cognito call with its exceptions translated to `AuthError`; nothing
 * here touches cookies or the database (see session.ts / account.ts).
 *
 * The app client has no secret, so none of these need a SECRET_HASH.
 */

let cached:
  { client: CognitoIdentityProviderClient; config: AuthConfig } | undefined;

export function getCognito() {
  if (!cached) {
    const config = readAuthConfig();
    cached = {
      client: new CognitoIdentityProviderClient({ region: config.region }),
      config,
    };
  }
  return cached;
}

/** For tests: drop the cached client so a new config/mocked client is picked up. */
export function resetCognitoForTests(client?: CognitoIdentityProviderClient) {
  cached = client ? { client, config: readAuthConfig() } : undefined;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toAuthError(err);
  }
}

/** Tokens Cognito issued. `refreshToken` is absent on a refresh. */
export interface IssuedTokens {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
}

function toTokens(result: AuthenticationResultType | undefined): IssuedTokens {
  if (!result?.AccessToken || !result.IdToken) {
    throw new AuthError('unknown', 'Cognito returned no tokens');
  }
  return {
    accessToken: result.AccessToken,
    idToken: result.IdToken,
    refreshToken: result.RefreshToken,
  };
}

export async function passwordAuth(
  email: string,
  password: string
): Promise<IssuedTokens> {
  const { client, config } = getCognito();
  const res = await call(() =>
    client.send(
      new InitiateAuthCommand({
        ClientId: config.clientId,
        AuthFlow: 'USER_PASSWORD_AUTH',
        AuthParameters: { USERNAME: email, PASSWORD: password },
      })
    )
  );
  if (res.ChallengeName === 'NEW_PASSWORD_REQUIRED') {
    throw new AuthError('new_password_required');
  }
  if (res.ChallengeName) {
    throw new AuthError(
      'unknown',
      `Unsupported challenge ${res.ChallengeName}`
    );
  }
  return toTokens(res.AuthenticationResult);
}

export async function refreshAuth(refreshToken: string): Promise<IssuedTokens> {
  const { client, config } = getCognito();
  const res = await call(() =>
    client.send(
      new InitiateAuthCommand({
        ClientId: config.clientId,
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      })
    )
  );
  return toTokens(res.AuthenticationResult);
}

export async function signUpUser(input: {
  email: string;
  password: string;
  name?: string;
}): Promise<{ userId: string; confirmed: boolean }> {
  const { client, config } = getCognito();
  const attributes = [{ Name: 'email', Value: input.email }];
  if (input.name) attributes.push({ Name: 'name', Value: input.name });
  const res = await call(() =>
    client.send(
      new SignUpCommand({
        ClientId: config.clientId,
        Username: input.email,
        Password: input.password,
        UserAttributes: attributes,
      })
    )
  );
  return { userId: res.UserSub ?? '', confirmed: res.UserConfirmed ?? false };
}

export async function confirmSignUpCode(
  email: string,
  code: string
): Promise<void> {
  const { client, config } = getCognito();
  await call(() =>
    client.send(
      new ConfirmSignUpCommand({
        ClientId: config.clientId,
        Username: email,
        ConfirmationCode: code,
      })
    )
  );
}

export async function resendConfirmationCode(email: string): Promise<void> {
  const { client, config } = getCognito();
  await call(() =>
    client.send(
      new ResendConfirmationCodeCommand({
        ClientId: config.clientId,
        Username: email,
      })
    )
  );
}

export async function sendPasswordResetCode(email: string): Promise<void> {
  const { client, config } = getCognito();
  await call(() =>
    client.send(
      new ForgotPasswordCommand({ ClientId: config.clientId, Username: email })
    )
  );
}

export async function resetPasswordWithCode(
  email: string,
  code: string,
  newPassword: string
): Promise<void> {
  const { client, config } = getCognito();
  await call(() =>
    client.send(
      new ConfirmForgotPasswordCommand({
        ClientId: config.clientId,
        Username: email,
        ConfirmationCode: code,
        Password: newPassword,
      })
    )
  );
}

export async function changeUserPassword(
  accessToken: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const { client } = getCognito();
  await call(() =>
    client.send(
      new ChangePasswordCommand({
        AccessToken: accessToken,
        PreviousPassword: currentPassword,
        ProposedPassword: newPassword,
      })
    )
  );
}

export async function updateUserEmail(
  accessToken: string,
  email: string
): Promise<void> {
  const { client } = getCognito();
  await call(() =>
    client.send(
      new UpdateUserAttributesCommand({
        AccessToken: accessToken,
        UserAttributes: [{ Name: 'email', Value: email }],
      })
    )
  );
}

export async function verifyUserEmail(
  accessToken: string,
  code: string
): Promise<void> {
  const { client } = getCognito();
  await call(() =>
    client.send(
      new VerifyUserAttributeCommand({
        AccessToken: accessToken,
        AttributeName: 'email',
        Code: code,
      })
    )
  );
}

/** Revoke one refresh token (and the access tokens it issued): this device. */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  const { client, config } = getCognito();
  await call(() =>
    client.send(
      new RevokeTokenCommand({ ClientId: config.clientId, Token: refreshToken })
    )
  );
}

/** Revoke every refresh token of the user: all devices. */
export async function globalSignOut(accessToken: string): Promise<void> {
  const { client } = getCognito();
  await call(() =>
    client.send(new GlobalSignOutCommand({ AccessToken: accessToken }))
  );
}
