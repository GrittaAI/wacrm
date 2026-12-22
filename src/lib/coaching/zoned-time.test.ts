import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  localParts,
  normalizeTime,
  weekdayOf,
  zonedTimeToUtc,
} from './zoned-time';

describe('zoned time', () => {
  it('reads the local date, weekday and hour in a timezone', () => {
    // 2026-12-19 20:00 UTC is Sunday 01:30 in India.
    const p = localParts(new Date('2026-12-19T20:00:00Z'), 'Asia/Kolkata');
    expect(p).toEqual({ date: '2026-12-20', weekday: 0, hour: 1, minute: 30 });
  });

  it('turns local wall time into the right instant', () => {
    expect(zonedTimeToUtc('2026-12-20', '09:00', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-20T03:30:00.000Z'
    );
    // New York in winter (UTC-5) and summer (UTC-4).
    expect(zonedTimeToUtc('2026-12-20', '09:00', 'America/New_York').toISOString()).toBe(
      '2026-12-20T14:00:00.000Z'
    );
    expect(zonedTimeToUtc('2026-07-05', '09:00', 'America/New_York').toISOString()).toBe(
      '2026-07-05T13:00:00.000Z'
    );
  });

  it('does date arithmetic on calendar days', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekdayOf('2026-12-20')).toBe(0);
    expect(weekdayOf('2026-12-22')).toBe(2);
    expect(daysBetween('2026-12-01', '2026-12-22')).toBe(21);
    expect(daysBetween('2026-12-22', '2026-12-01')).toBe(-21);
  });

  it('normalises database times', () => {
    expect(normalizeTime('09:00:00')).toBe('09:00');
    expect(normalizeTime('9:05')).toBe('09:05');
    expect(normalizeTime('24:00')).toBeNull();
    expect(normalizeTime('nine')).toBeNull();
    expect(normalizeTime(null)).toBeNull();
  });
});
