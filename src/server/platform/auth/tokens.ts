import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { FetchError, JwtExpiredError } from 'aws-jwt-verify/error';
import type { Jwks } from 'aws-jwt-verify/jwk';
import { readAuthConfig } from './config';

/**
 * Local verification of Cognito tokens against the pool's JWKS (fetched
 * once per process and cached by aws-jwt-verify). Nothing read from a
 * cookie is trusted until it passes here: signature, issuer, client id,
 * token use and expiry are all checked.
 */

/** The signed-in user, as the rest of the app sees them. */
export interface AuthUser {
  /** Cognito `sub`; also `auth.users.id` and what RLS's auth.uid() returns. */
  id: string;
  email: string;
  emailVerified: boolean;
  /** The `name` attribute given at sign-up, if any. */
  name: string | null;
}

export type VerifyResult =
  | { ok: true; user: AuthUser; expiresAt: number }
  /** Well-formed and signed by the pool, but past its expiry: refresh. */
  | { ok: false; reason: 'expired' }
  /** Forged, for another pool/client, or malformed: drop it. */
  | { ok: false; reason: 'invalid' }
  /** JWKS could not be fetched; says nothing about the token. */
  | { ok: false; reason: 'unavailable' };

function createVerifiers() {
  const { userPoolId, clientId } = readAuthConfig();
  return {
    access: CognitoJwtVerifier.create({
      userPoolId,
      clientId,
      tokenUse: 'access',
    }),
    id: CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'id' }),
  };
}

let verifiers: ReturnType<typeof createVerifiers> | undefined;

function getVerifiers() {
  verifiers ??= createVerifiers();
  return verifiers;
}

/**
 * For tests: rebuild the verifiers for the current env and, when given,
 * preload the JWKS so no network call is made.
 */
export function resetVerifiersForTests(jwks?: Jwks) {
  verifiers = undefined;
  if (jwks) {
    const v = getVerifiers();
    v.access.cacheJwks(jwks);
    v.id.cacheJwks(jwks);
  }
}

function classify(err: unknown): VerifyResult {
  if (err instanceof JwtExpiredError) return { ok: false, reason: 'expired' };
  if (err instanceof FetchError) return { ok: false, reason: 'unavailable' };
  return { ok: false, reason: 'invalid' };
}

/**
 * Verify the access and ID token of one session. Both must be valid and
 * belong to the same user. The access token proves the session; the ID
 * token carries the profile claims (email, name).
 */
export async function verifySessionTokens(
  accessToken: string,
  idToken: string
): Promise<VerifyResult> {
  const v = getVerifiers();
  try {
    const [access, id] = await Promise.all([
      v.access.verify(accessToken),
      v.id.verify(idToken),
    ]);
    if (access.sub !== id.sub || typeof id.email !== 'string') {
      return { ok: false, reason: 'invalid' };
    }
    return {
      ok: true,
      user: {
        id: id.sub,
        email: id.email,
        emailVerified: id.email_verified === true,
        name: typeof id.name === 'string' && id.name ? id.name : null,
      },
      expiresAt: Math.min(access.exp, id.exp),
    };
  } catch (err) {
    return classify(err);
  }
}
