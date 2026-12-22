import type { CheckinState } from './types';
import {
  addDays,
  daysBetween,
  localParts,
  weekdayOf,
  zonedTimeToUtc,
} from './zoned-time';

/**
 * When each weekly check-in is due.
 *
 * Week 1's check-in is the first check-in day at least six days after
 * the start, so the client has had (about) a week before the first
 * one: a Monday start with Sunday check-ins is due that Sunday, a
 * Sunday start the next Sunday. Week n is due 7·(n−1) days later.
 * The last check-in is the last one on or before the end date.
 */

export interface ClientSchedule {
  start_date: string;
  end_date: string;
  checkin_weekday: number;
  checkin_time: string;
}

export function firstDueDate(startDate: string, weekday: number): string {
  const earliest = addDays(startDate, 6);
  const shift = (weekday - weekdayOf(earliest) + 7) % 7;
  return addDays(earliest, shift);
}

export function dueDateForWeek(client: ClientSchedule, week: number): string {
  return addDays(
    firstDueDate(client.start_date, client.checkin_weekday),
    7 * (week - 1)
  );
}

/** How many check-ins the package has (at least one). */
export function totalCheckins(client: ClientSchedule): number {
  const first = firstDueDate(client.start_date, client.checkin_weekday);
  const span = daysBetween(first, client.end_date);
  return span < 0 ? 1 : Math.floor(span / 7) + 1;
}

export function dueInstant(
  client: ClientSchedule,
  week: number,
  timeZone: string
): Date {
  return zonedTimeToUtc(
    dueDateForWeek(client, week),
    client.checkin_time.slice(0, 5),
    timeZone
  );
}

/** The latest week whose check-in time has passed, or null (none yet). */
export function latestDueWeek(
  client: ClientSchedule,
  now: Date,
  timeZone: string
): number | null {
  const total = totalCheckins(client);
  let found: number | null = null;
  for (let week = 1; week <= total; week++) {
    if (dueInstant(client, week, timeZone).getTime() <= now.getTime()) {
      found = week;
    } else break;
  }
  return found;
}

/** The next check-in still to come, or null when the package is done. */
export function nextDue(
  client: ClientSchedule,
  now: Date,
  timeZone: string
): { week: number; at: Date } | null {
  const total = totalCheckins(client);
  for (let week = 1; week <= total; week++) {
    const at = dueInstant(client, week, timeZone);
    if (at.getTime() > now.getTime()) return { week, at };
  }
  return null;
}

/** Programme week the client is in today (1-based, capped at the length). */
export function programmeWeek(
  client: { start_date: string; length_weeks: number },
  today: string
): number {
  const days = daysBetween(client.start_date, today);
  if (days < 0) return 0;
  return Math.min(Math.floor(days / 7) + 1, client.length_weeks);
}

/** Last check-in send is only caught up within this window (cron downtime). */
export const CATCH_UP_HOURS = 36;

export interface SendCandidate {
  id: string;
  status: 'active' | 'paused' | 'ended';
  schedule: ClientSchedule;
  timeZone: string;
}

/**
 * Which clients need this week's check-in link now: active, their
 * latest check-in time has passed within the catch-up window, and
 * that week has no check-in yet.
 */
export function planCheckinSends(
  clients: readonly SendCandidate[],
  existingWeeks: ReadonlyMap<string, ReadonlySet<number>>,
  now: Date
): Array<{ clientId: string; week: number; dueAt: Date }> {
  const plan: Array<{ clientId: string; week: number; dueAt: Date }> = [];
  for (const client of clients) {
    if (client.status !== 'active') continue;
    const week = latestDueWeek(client.schedule, now, client.timeZone);
    if (week === null) continue;
    const dueAt = dueInstant(client.schedule, week, client.timeZone);
    if (now.getTime() - dueAt.getTime() > CATCH_UP_HOURS * 3_600_000) continue;
    if (existingWeeks.get(client.id)?.has(week)) continue;
    plan.push({ clientId: client.id, week, dueAt });
  }
  return plan;
}

/**
 * The one evening reminder: 7 PM local on the due day, or 8 hours after
 * the due time when that is later (a check-in due in the evening).
 */
export function reminderAt(dueAt: Date, timeZone: string): Date {
  const dueLocal = localParts(dueAt, timeZone);
  const evening = zonedTimeToUtc(dueLocal.date, '19:00', timeZone);
  const minimum = dueAt.getTime() + 2 * 3_600_000;
  return evening.getTime() >= minimum
    ? evening
    : new Date(dueAt.getTime() + 8 * 3_600_000);
}

export function shouldSendReminder(
  sub: {
    status: CheckinState;
    due_at: string;
    link_sent_at: string | null;
    reminder_sent_at: string | null;
  },
  now: Date,
  timeZone: string,
  missedAfterHours: number
): boolean {
  if (sub.status !== 'open' || !sub.link_sent_at || sub.reminder_sent_at) {
    return false;
  }
  const due = new Date(sub.due_at);
  const at = reminderAt(due, timeZone);
  const missed = due.getTime() + missedAfterHours * 3_600_000;
  return now.getTime() >= at.getTime() && now.getTime() < missed;
}

export type CheckinDisplay = 'open' | 'missed' | 'submitted' | 'reviewed';

/** "Missed" is an open check-in past the account's grace period. */
export function checkinDisplayState(
  sub: { status: CheckinState; due_at: string },
  now: Date,
  missedAfterHours: number
): CheckinDisplay {
  if (sub.status !== 'open') return sub.status;
  const late = now.getTime() - new Date(sub.due_at).getTime();
  return late > missedAfterHours * 3_600_000 ? 'missed' : 'open';
}

/** The private link stays valid until the next week's link replaces it. */
export const LINK_VALID_DAYS = 8;
export function linkExpiry(dueAt: Date): Date {
  return new Date(dueAt.getTime() + LINK_VALID_DAYS * 86_400_000);
}
