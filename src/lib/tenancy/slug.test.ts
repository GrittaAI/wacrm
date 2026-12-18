import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  RESERVED_SLUGS,
  isReservedSlug,
  isValidSlug,
  slugProblem,
  suggestSlug,
} from './slug';

describe('slugProblem', () => {
  it.each(['abc', 'coach-raj', 'fit4life', 'a1b', 'x'.repeat(32)])(
    'accepts %s',
    (slug) => {
      expect(slugProblem(slug)).toBeNull();
      expect(isValidSlug(slug)).toBe(true);
    }
  );

  it.each([
    ['ab', 'too_short'],
    ['x'.repeat(33), 'too_long'],
    ['Coach', 'invalid_characters'],
    ['coach_raj', 'invalid_characters'],
    ['coach.raj', 'invalid_characters'],
    ['coäch', 'invalid_characters'],
    ['1coach', 'must_start_with_letter'],
    ['-coach', 'must_start_with_letter'],
    ['coach-', 'trailing_hyphen'],
    ['coach--raj', 'double_hyphen'],
    ['xn--80ak6aa92e', 'double_hyphen'],
    ['www', 'reserved'],
    ['admin', 'reserved'],
    ['crm', 'reserved'],
  ])('rejects %s (%s)', (slug, problem) => {
    expect(slugProblem(slug)).toBe(problem);
    expect(isValidSlug(slug)).toBe(false);
  });

  it('keeps the reserved list sorted and lower-case', () => {
    expect([...RESERVED_SLUGS]).toEqual([...RESERVED_SLUGS].sort());
    for (const s of RESERVED_SLUGS) expect(s).toBe(s.toLowerCase());
    expect(isReservedSlug('www')).toBe(true);
    expect(isReservedSlug('coach-raj')).toBe(false);
  });
});

describe('suggestSlug', () => {
  it.each([
    ["Raj's Fitness Studio", 'rajs-fitness-studio'],
    ['  Müller   Coaching!! ', 'muller-coaching'],
    ['24/7 Gym', 'gym'],
    ['Admin', 'admin-coach'],
    [
      'A very long coaching business name that goes on',
      'a-very-long-coaching-business-na',
    ],
  ])('%s → %s', (name, slug) => {
    expect(suggestSlug(name)).toBe(slug);
  });

  it.each(['', '!!!', '123', 'ab'])('gives up on %j', (name) => {
    expect(suggestSlug(name)).toBeNull();
  });
});

describe('migration 064', () => {
  const sql = readFileSync(
    join(process.cwd(), 'supabase/migrations/064_coach_os.sql'),
    'utf8'
  );

  it('reserves exactly the same slugs as the app', () => {
    const body = sql.match(
      /account_slug_is_reserved[\s\S]*?ARRAY\[([\s\S]*?)\]::TEXT\[\]/
    );
    expect(body).not.toBeNull();
    const inSql = [...body![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(inSql).toEqual([...RESERVED_SLUGS]);
  });

  it('uses the same pattern as the app', () => {
    expect(sql).toContain("'^[a-z][a-z0-9-]{1,30}[a-z0-9]$'");
  });
});
