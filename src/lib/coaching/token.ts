import { createHash, randomBytes } from 'node:crypto';

/**
 * The private check-in link: /c/<token>. The token is 32 random bytes
 * (base64url, 43 characters); only its sha256 is stored, so a database
 * read can't produce working links.
 */
export function generateCheckinToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashCheckinToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Shape check before any lookup: anything else is simply "not found". */
export function isWellFormedToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
