import { addDays } from './zoned-time';

/** Last day of a package: a 12-week package from Mon 7 Dec ends Sun 28 Feb. */
export function endDateFor(startDate: string, lengthWeeks: number): string {
  return addDays(startDate, lengthWeeks * 7 - 1);
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
