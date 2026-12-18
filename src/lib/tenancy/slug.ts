/**
 * Account slugs: the `<slug>` in `<slug>.crm.grittaai.com`.
 *
 * The database enforces the same rules (migration 064,
 * `account_slug_is_valid`); this copy lets forms explain a refusal
 * before a round trip, and lets the host resolver ignore labels that
 * can never belong to an account. `slug.test.ts` fails if the two
 * reserved lists drift apart.
 */

/** Labels the platform keeps for itself. Keep sorted; mirrors 064. */
export const RESERVED_SLUGS: readonly string[] = [
  'admin',
  'api',
  'app',
  'apps',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'console',
  'crm',
  'dashboard',
  'dev',
  'docs',
  'email',
  'ftp',
  'gritta',
  'grittaai',
  'help',
  'internal',
  'login',
  'logout',
  'mail',
  'main',
  'media',
  'preview',
  'prod',
  'production',
  'pushup',
  'root',
  'secure',
  'settings',
  'signin',
  'signup',
  'smtp',
  'sso',
  'staging',
  'static',
  'status',
  'support',
  'system',
  'test',
  'webhook',
  'webhooks',
  'www',
];

const RESERVED = new Set(RESERVED_SLUGS);

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 32;

const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;

export type SlugProblem =
  | 'too_short'
  | 'too_long'
  | 'invalid_characters'
  | 'must_start_with_letter'
  | 'trailing_hyphen'
  | 'double_hyphen'
  | 'reserved';

/** Why `slug` can't be used, or null when it can. */
export function slugProblem(slug: string): SlugProblem | null {
  if (slug.length < SLUG_MIN_LENGTH) return 'too_short';
  if (slug.length > SLUG_MAX_LENGTH) return 'too_long';
  if (!/^[a-z0-9-]+$/.test(slug)) return 'invalid_characters';
  if (!/^[a-z]/.test(slug)) return 'must_start_with_letter';
  if (slug.endsWith('-')) return 'trailing_hyphen';
  if (slug.includes('--')) return 'double_hyphen';
  if (RESERVED.has(slug)) return 'reserved';
  return null;
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED.has(slug);
}

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && slugProblem(slug) === null;
}

/**
 * Best-effort slug from a display name ("Raj's Fitness Studio" →
 * "rajs-fitness-studio"). The result may still be taken or reserved;
 * returns null when nothing usable is left.
 */
export function suggestSlug(name: string): string | null {
  let slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, '');
  if (RESERVED.has(slug)) slug = `${slug}-coach`;
  return isValidSlug(slug) ? slug : null;
}
