import { describe, expect, it } from 'vitest';
import { dealStatusFor, isLostReason, shortDuration, stageAfterCoachReply, waitLevel } from './enquiries';

describe('enquiries', () => {
  it('maps stages to deal status', () => {
    expect(dealStatusFor('won')).toBe('won');
    expect(dealStatusFor('lost')).toBe('lost');
    expect(dealStatusFor('call_booked')).toBe('open');
  });

  it('moves only New to Replied when the coach answers', () => {
    expect(stageAfterCoachReply('new')).toBe('replied');
    expect(stageAfterCoachReply('call_booked')).toBeNull();
  });

  it('measures how long someone has waited for a reply', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    expect(waitLevel(null, null, now).level).toBe('none');
    expect(waitLevel('2026-12-22T11:30:00Z', null, now)).toEqual({ level: 'fresh', minutes: 30 });
    expect(waitLevel('2026-12-22T08:00:00Z', '2026-12-22T07:00:00Z', now).level).toBe('waiting');
    expect(waitLevel('2026-12-20T08:00:00Z', null, now).level).toBe('overdue');
    expect(waitLevel('2026-12-22T08:00:00Z', '2026-12-22T09:00:00Z', now).level).toBe('none');
  });

  it('formats short durations', () => {
    expect(shortDuration(0)).toEqual({ unit: 'm', value: 1 });
    expect(shortDuration(150)).toEqual({ unit: 'h', value: 2 });
    expect(shortDuration(3000)).toEqual({ unit: 'd', value: 2 });
  });

  it('knows the lost reasons', () => {
    expect(isLostReason('price')).toBe(true);
    expect(isLostReason('ghosted')).toBe(false);
  });
});
