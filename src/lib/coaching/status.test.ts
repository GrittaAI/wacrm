import { describe, expect, it } from 'vitest';
import { computeClientStatus, statusRank, type StatusInput } from './status';

const now = new Date('2026-12-22T06:00:00Z');
const base: StatusInput = {
  lifecycle: 'active',
  startDate: '2026-11-01',
  endDate: '2027-03-01',
  today: '2026-12-22',
  now,
  checkins: ['reviewed', 'reviewed'],
  awaitingReply: false,
  lastClientActivityAt: '2026-12-21T10:00:00Z',
  atRiskQuietDays: 4,
  endingSoonDays: 14,
};

describe('computeClientStatus', () => {
  it('is on track when nothing needs attention', () => {
    expect(computeClientStatus(base)).toEqual({ status: 'on_track', reason: 'on_track' });
  });

  it('puts a check-in to review or an unanswered message first', () => {
    expect(computeClientStatus({ ...base, checkins: ['submitted', 'missed'] }).status).toBe('waiting');
    expect(computeClientStatus({ ...base, awaitingReply: true, checkins: ['missed', 'missed'] })).toEqual({
      status: 'waiting',
      reason: 'message_unanswered',
    });
  });

  it('flags two missed check-ins or a quiet client as at risk', () => {
    expect(computeClientStatus({ ...base, checkins: ['missed', 'missed'] }).reason).toBe('two_missed');
    expect(
      computeClientStatus({ ...base, lastClientActivityAt: '2026-12-17T05:00:00Z' }).reason
    ).toBe('quiet');
    expect(computeClientStatus({ ...base, lastClientActivityAt: null }).reason).toBe('quiet');
  });

  it('shows one missed check-in', () => {
    expect(computeClientStatus({ ...base, checkins: ['missed', 'reviewed'] }).status).toBe('missed');
  });

  it('warns when the package ends soon', () => {
    expect(computeClientStatus({ ...base, endDate: '2027-01-04' }).status).toBe('ending_soon');
  });

  it('marks the first week as new, without calling them quiet', () => {
    expect(
      computeClientStatus({ ...base, startDate: '2026-12-20', lastClientActivityAt: null, checkins: [] }).status
    ).toBe('new');
  });

  it('respects paused and ended', () => {
    expect(computeClientStatus({ ...base, lifecycle: 'paused', awaitingReply: true }).status).toBe('paused');
    expect(computeClientStatus({ ...base, lifecycle: 'ended' }).status).toBe('ended');
    expect(computeClientStatus({ ...base, endDate: '2026-12-21' }).status).toBe('ended');
  });

  it('ranks the most urgent first', () => {
    expect(statusRank('waiting')).toBeLessThan(statusRank('at_risk'));
    expect(statusRank('on_track')).toBeLessThan(statusRank('paused'));
  });
});
