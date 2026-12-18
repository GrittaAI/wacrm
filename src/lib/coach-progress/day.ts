import { DEFAULT_PROGRESS_SETTINGS } from './types';

/**
 * The calendar day (YYYY-MM-DD) `at` falls on in `timeZone`. A photo
 * sent at 01:30 IST on the 5th belongs to the 5th, even though it is
 * still the 4th in UTC.
 */
export function entryDateFor(at: Date, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format(DEFAULT_PROGRESS_SETTINGS.timezone);
  }
}

/** Today's date in `timeZone`, for the manual entry form. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return entryDateFor(now, timeZone);
}
