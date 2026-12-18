import 'server-only';

/**
 * Auth module: who the signed-in user is, and the flows that change it.
 * Backed by a Cognito user pool; tokens live in httpOnly cookies and are
 * verified locally against the pool's JWKS on every read.
 *
 *   getSession() / requireUser()   server components, route handlers,
 *                                  server actions
 *   signIn / signUp / signOut …    server actions and route handlers
 *                                  (they write cookies)
 *   refreshProxySession(request)   the request proxy (src/middleware.ts)
 *
 * The user's id is the Cognito `sub`, which is also `auth.users.id` and
 * what RLS's auth.uid() returns. Feature code imports from
 * "@/server/platform/auth", never from the AWS SDK.
 */
export {
  changePassword,
  confirmEmailChange,
  confirmForgotPassword,
  confirmSignUp,
  forgotPassword,
  refreshSession,
  requestEmailChange,
  resendSignUpCode,
  signIn,
  signOut,
  signUp,
} from './operations';
export type { SignUpInput } from './operations';
export {
  getSession,
  refreshProxySession,
  requireUser,
  SESSION_COOKIES,
} from './session';
export type { ProxySession, Session } from './session';
export type { AuthUser } from './tokens';
export { AuthError, UnauthenticatedError } from './errors';
export type { AuthErrorCode } from './errors';
