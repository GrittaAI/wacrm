// The Cognito user pool's password policy (infra/lib/wacrm-stack.ts:
// 10+ characters with a lowercase letter, an uppercase letter and a
// digit). Checked in the browser only to give a quick message; Cognito
// enforces it and answers `invalid_password` otherwise.

export const MIN_PASSWORD_LENGTH = 10;

export function meetsPasswordPolicy(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password)
  );
}
