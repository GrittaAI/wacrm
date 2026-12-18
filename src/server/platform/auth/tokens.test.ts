import { beforeEach, describe, expect, it } from 'vitest';
import { resetVerifiersForTests, verifySessionTokens } from './tokens';
import {
  accessToken,
  foreignKey,
  idToken,
  ISSUER,
  now,
  setAuthEnv,
  signJwt,
  SUB,
  TEST_JWKS,
} from './test-tokens';

beforeEach(() => {
  setAuthEnv();
  // Preloaded JWKS: no network call is ever made.
  resetVerifiersForTests(TEST_JWKS);
});

describe('verifySessionTokens', () => {
  it('accepts a matching access + ID token pair and maps the user', async () => {
    const result = await verifySessionTokens(accessToken(), idToken());
    expect(result).toMatchObject({
      ok: true,
      user: {
        id: SUB,
        email: 'coach@example.com',
        emailVerified: true,
        name: 'Asha Coach',
      },
    });
  });

  it('reports the earlier of the two expiries', async () => {
    const exp = now() + 120;
    const result = await verifySessionTokens(accessToken({ exp }), idToken());
    expect(result.ok && result.expiresAt).toBe(exp);
  });

  it('says "expired" for an expired but genuine token, so the caller refreshes', async () => {
    const result = await verifySessionTokens(
      accessToken({ exp: now() - 60 }),
      idToken()
    );
    expect(result).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a token signed with a key the pool never published', async () => {
    const forged = signJwt(
      {
        sub: SUB,
        iss: ISSUER,
        client_id: 'test-client-id',
        token_use: 'access',
        exp: now() + 3600,
        iat: now(),
      },
      foreignKey
    );
    expect(await verifySessionTokens(forged, idToken())).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects tokens for another app client or pool', async () => {
    expect(
      await verifySessionTokens(accessToken({ client_id: 'other' }), idToken())
    ).toEqual({ ok: false, reason: 'invalid' });
    expect(
      await verifySessionTokens(
        accessToken({ iss: 'https://cognito-idp.ap-south-1.amazonaws.com/x' }),
        idToken()
      )
    ).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects an ID token passed as the access token', async () => {
    expect(await verifySessionTokens(idToken(), idToken())).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects a pair belonging to two different users', async () => {
    const other = idToken({ sub: '33333333-3333-4333-8333-333333333333' });
    expect(await verifySessionTokens(accessToken(), other)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects garbage', async () => {
    expect(await verifySessionTokens('not-a-jwt', 'x.y.z')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('maps an absent name to null and unverified email to false', async () => {
    const result = await verifySessionTokens(
      accessToken(),
      idToken({ name: undefined, email_verified: false })
    );
    expect(result.ok && result.user).toMatchObject({
      name: null,
      emailVerified: false,
    });
  });
});
