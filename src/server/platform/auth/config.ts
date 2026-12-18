/**
 * Where the user pool lives. Read from the environment on first use (not
 * at import) so a build without auth configured still succeeds, and fail
 * with a message that names the missing variables.
 */
export interface AuthConfig {
  userPoolId: string;
  clientId: string;
  region: string;
  /** Optional cookie `Domain`; unset means host-only cookies. */
  cookieDomain?: string;
}

export function readAuthConfig(): AuthConfig {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID;
  // The pool id is `<region>_<id>`, so the region can be derived from it
  // when AWS_REGION is not set (local `next dev`).
  const region = process.env.AWS_REGION || userPoolId?.split('_')[0];
  if (!userPoolId || !clientId || !region) {
    throw new Error(
      'COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID (and AWS_REGION) must be set to sign users in.'
    );
  }
  return {
    userPoolId,
    clientId,
    region,
    cookieDomain: process.env.AUTH_COOKIE_DOMAIN || undefined,
  };
}
