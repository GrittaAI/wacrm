import { describe, expect, it } from 'vitest';

import { entryDateFor, todayIn } from './day';

describe('entryDateFor', () => {
  it('uses the account’s timezone, not UTC', () => {
    // 2026-12-04T20:00Z is 01:30 on the 5th in India.
    const at = new Date('2026-12-04T20:00:00Z');
    expect(entryDateFor(at, 'Asia/Kolkata')).toBe('2026-12-05');
    expect(entryDateFor(at, 'UTC')).toBe('2026-12-04');
    expect(entryDateFor(at, 'America/Los_Angeles')).toBe('2026-12-04');
  });

  it('falls back to the default zone for an unknown zone', () => {
    const at = new Date('2026-12-04T20:00:00Z');
    expect(entryDateFor(at, 'Not/AZone')).toBe('2026-12-05');
  });

  it('todayIn formats "now"', () => {
    expect(todayIn('UTC', new Date('2027-01-02T03:04:05Z'))).toBe('2027-01-02');
  });
});
