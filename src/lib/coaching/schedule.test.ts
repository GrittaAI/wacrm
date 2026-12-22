import { describe, expect, it } from 'vitest';
import {
  checkinDisplayState,
  dueDateForWeek,
  dueInstant,
  firstDueDate,
  latestDueWeek,
  linkExpiry,
  nextDue,
  planCheckinSends,
  programmeWeek,
  reminderAt,
  shouldSendReminder,
  totalCheckins,
} from './schedule';

const IST = 'Asia/Kolkata';
// Monday 7 Dec 2026, 12 weeks, Sunday 9 AM check-ins.
const client = {
  start_date: '2026-12-07',
  end_date: '2027-03-01',
  checkin_weekday: 0,
  checkin_time: '09:00:00',
};

describe('check-in schedule', () => {
  it('puts week 1 on the first check-in day at least six days in', () => {
    expect(firstDueDate('2026-12-07', 0)).toBe('2026-12-13'); // Monday start → that Sunday
    expect(firstDueDate('2026-12-06', 0)).toBe('2026-12-13'); // Sunday start → next Sunday
    expect(firstDueDate('2026-12-10', 0)).toBe('2026-12-20'); // Thursday start → 10 days
    expect(firstDueDate('2026-12-07', 3)).toBe('2026-12-16'); // Wednesday check-ins
  });

  it('counts weeks from there and stops at the end date', () => {
    expect(dueDateForWeek(client, 1)).toBe('2026-12-13');
    expect(dueDateForWeek(client, 3)).toBe('2026-12-27');
    expect(totalCheckins(client)).toBe(12); // 13 Dec … 28 Feb
    expect(totalCheckins({ ...client, end_date: '2026-12-08' })).toBe(1);
  });

  it('knows the due instant in the client timezone', () => {
    expect(dueInstant(client, 2, IST).toISOString()).toBe('2026-12-20T03:30:00.000Z');
  });

  it('finds the latest due week and the next one', () => {
    const tuesday = new Date('2026-12-22T06:00:00Z');
    expect(latestDueWeek(client, tuesday, IST)).toBe(2);
    expect(nextDue(client, tuesday, IST)).toEqual({
      week: 3,
      at: new Date('2026-12-27T03:30:00Z'),
    });
    expect(latestDueWeek(client, new Date('2026-12-13T03:00:00Z'), IST)).toBeNull();
    expect(nextDue(client, new Date('2027-03-02T00:00:00Z'), IST)).toBeNull();
  });

  it('works out the programme week', () => {
    expect(programmeWeek({ start_date: '2026-12-07', length_weeks: 12 }, '2026-12-07')).toBe(1);
    expect(programmeWeek({ start_date: '2026-12-07', length_weeks: 12 }, '2026-12-22')).toBe(3);
    expect(programmeWeek({ start_date: '2026-12-07', length_weeks: 12 }, '2027-06-01')).toBe(12);
    expect(programmeWeek({ start_date: '2026-12-07', length_weeks: 12 }, '2026-12-01')).toBe(0);
  });
});

describe('planCheckinSends', () => {
  const sunday915 = new Date('2026-12-20T03:45:00Z');
  const base = { id: 'c1', status: 'active' as const, schedule: client, timeZone: IST };

  it('sends this week once the time has passed', () => {
    expect(planCheckinSends([base], new Map(), sunday915)).toEqual([
      { clientId: 'c1', week: 2, dueAt: new Date('2026-12-20T03:30:00Z') },
    ]);
  });

  it('skips a week that already has a check-in, and paused clients', () => {
    expect(planCheckinSends([base], new Map([['c1', new Set([2])]]), sunday915)).toEqual([]);
    expect(planCheckinSends([{ ...base, status: 'paused' }], new Map(), sunday915)).toEqual([]);
  });

  it('does not send old weeks after a long outage', () => {
    expect(planCheckinSends([base], new Map(), new Date('2026-12-22T06:00:00Z'))).toEqual([]);
  });

  it('sends nothing before the first check-in', () => {
    expect(planCheckinSends([base], new Map(), new Date('2026-12-10T00:00:00Z'))).toEqual([]);
  });
});

describe('reminders and missed check-ins', () => {
  const due = new Date('2026-12-20T03:30:00Z'); // Sunday 9 AM IST
  const open = {
    status: 'open' as const,
    due_at: due.toISOString(),
    link_sent_at: due.toISOString(),
    reminder_sent_at: null,
  };

  it('reminds at 7 PM on the due day', () => {
    expect(reminderAt(due, IST).toISOString()).toBe('2026-12-20T13:30:00.000Z');
    expect(shouldSendReminder(open, new Date('2026-12-20T13:00:00Z'), IST, 24)).toBe(false);
    expect(shouldSendReminder(open, new Date('2026-12-20T13:31:00Z'), IST, 24)).toBe(true);
  });

  it('reminds 8 hours later for an evening check-in', () => {
    const evening = new Date('2026-12-20T12:30:00Z'); // 6 PM IST
    expect(reminderAt(evening, IST).toISOString()).toBe('2026-12-20T20:30:00.000Z');
  });

  it('reminds once, only while open, and not after it counts as missed', () => {
    const now = new Date('2026-12-20T14:00:00Z');
    expect(shouldSendReminder({ ...open, reminder_sent_at: now.toISOString() }, now, IST, 24)).toBe(false);
    expect(shouldSendReminder({ ...open, status: 'submitted' }, now, IST, 24)).toBe(false);
    expect(shouldSendReminder({ ...open, link_sent_at: null }, now, IST, 24)).toBe(false);
    expect(shouldSendReminder(open, new Date('2026-12-21T04:00:00Z'), IST, 24)).toBe(false);
  });

  it('calls an open check-in missed after the grace period', () => {
    expect(checkinDisplayState(open, new Date('2026-12-21T03:00:00Z'), 24)).toBe('open');
    expect(checkinDisplayState(open, new Date('2026-12-21T04:00:00Z'), 24)).toBe('missed');
    expect(checkinDisplayState({ ...open, status: 'reviewed' }, new Date('2027-01-01'), 24)).toBe('reviewed');
  });

  it('keeps the link valid for 8 days', () => {
    expect(linkExpiry(due).toISOString()).toBe('2026-12-28T03:30:00.000Z');
  });
});
