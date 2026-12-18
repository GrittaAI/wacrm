/**
 * Every failure the auth module reports to callers. Cognito's exception
 * names stay inside this module; the UI maps a code to a message.
 */
export type AuthErrorCode =
  /** Wrong email or password, unknown user, or a revoked session. */
  | 'invalid_credentials'
  /** Signed up but the emailed code was never entered. */
  | 'user_not_confirmed'
  /** Sign-up (or email change) for an email that is already registered. */
  | 'user_exists'
  /** The verification / reset code does not match. */
  | 'invalid_code'
  /** The verification / reset code is too old. */
  | 'expired_code'
  /** The new password does not meet the pool's password policy. */
  | 'invalid_password'
  /** Missing or malformed input (bad email, empty code). */
  | 'invalid_input'
  /** Cognito throttled us or the user (too many attempts). */
  | 'rate_limited'
  /** An admin reset the password: the user must use "forgot password". */
  | 'password_reset_required'
  /** An admin-created user must choose a password before signing in. */
  | 'new_password_required'
  /** No valid session for an operation that needs one. */
  | 'unauthenticated'
  /** Anything else (Cognito unavailable, misconfiguration). */
  | 'unknown';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message?: string, options?: ErrorOptions) {
    super(message ?? code, options);
    this.name = 'AuthError';
    this.code = code;
  }
}

/**
 * Thrown by `requireUser()` when the request carries no valid session.
 * `status` lets route handlers answer 401 without knowing this module.
 */
export class UnauthenticatedError extends AuthError {
  readonly status = 401 as const;

  constructor() {
    super('unauthenticated', 'Not signed in');
    this.name = 'UnauthenticatedError';
  }
}

const CODE_BY_EXCEPTION: Record<string, AuthErrorCode> = {
  NotAuthorizedException: 'invalid_credentials',
  // With `preventUserExistenceErrors` Cognito answers NotAuthorized for
  // unknown users; map this one the same way in case it is ever off, so
  // the UI never reveals whether an email is registered.
  UserNotFoundException: 'invalid_credentials',
  UserNotConfirmedException: 'user_not_confirmed',
  UsernameExistsException: 'user_exists',
  AliasExistsException: 'user_exists',
  CodeMismatchException: 'invalid_code',
  ExpiredCodeException: 'expired_code',
  InvalidPasswordException: 'invalid_password',
  PasswordHistoryPolicyViolationException: 'invalid_password',
  InvalidParameterException: 'invalid_input',
  LimitExceededException: 'rate_limited',
  TooManyRequestsException: 'rate_limited',
  TooManyFailedAttemptsException: 'rate_limited',
  CodeDeliveryFailureException: 'unknown',
  PasswordResetRequiredException: 'password_reset_required',
};

/** Translate an AWS SDK exception (or anything thrown) into an AuthError. */
export function toAuthError(err: unknown): AuthError {
  if (err instanceof AuthError) return err;
  const name = (err as { name?: string } | null)?.name ?? '';
  const message = (err as { message?: string } | null)?.message;
  return new AuthError(CODE_BY_EXCEPTION[name] ?? 'unknown', message, {
    cause: err,
  });
}
