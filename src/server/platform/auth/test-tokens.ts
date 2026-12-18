// Test helper: mint Cognito-shaped JWTs signed with a throwaway RSA key,
// plus the JWKS to verify them. Used by the auth module's unit tests only.
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import type { Jwks } from 'aws-jwt-verify/jwk';

export const POOL_ID = 'ap-south-1_TestPool1';
export const CLIENT_ID = 'test-client-id';
export const ISSUER = `https://cognito-idp.ap-south-1.amazonaws.com/${POOL_ID}`;
export const SUB = '22222222-2222-4222-8222-222222222222';

const KID = 'test-key-1';
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

export const TEST_JWKS = {
  keys: [
    {
      ...publicKey.export({ format: 'jwk' }),
      kid: KID,
      alg: 'RS256',
      use: 'sig',
    },
  ],
} as unknown as Jwks;

const b64 = (v: unknown) =>
  Buffer.from(JSON.stringify(v)).toString('base64url');

export function signJwt(
  payload: Record<string, unknown>,
  key: KeyObject = privateKey
): string {
  const head = b64({ alg: 'RS256', kid: KID, typ: 'JWT' });
  const body = b64(payload);
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key);
  return `${head}.${body}.${sig.toString('base64url')}`;
}

export const now = () => Math.floor(Date.now() / 1000);

export function accessToken(over: Record<string, unknown> = {}): string {
  return signJwt({
    sub: SUB,
    iss: ISSUER,
    client_id: CLIENT_ID,
    token_use: 'access',
    scope: 'aws.cognito.signin.user.admin',
    iat: now() - 10,
    exp: now() + 3600,
    ...over,
  });
}

export function idToken(over: Record<string, unknown> = {}): string {
  return signJwt({
    sub: SUB,
    iss: ISSUER,
    aud: CLIENT_ID,
    token_use: 'id',
    email: 'coach@example.com',
    email_verified: true,
    name: 'Asha Coach',
    iat: now() - 10,
    exp: now() + 3600,
    ...over,
  });
}

/** A key the pool never published: tokens signed with it must be rejected. */
export const foreignKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
}).privateKey;

export function setAuthEnv() {
  process.env.COGNITO_USER_POOL_ID = POOL_ID;
  process.env.COGNITO_CLIENT_ID = CLIENT_ID;
  process.env.AWS_REGION = 'ap-south-1';
  delete process.env.AUTH_COOKIE_DOMAIN;
}
