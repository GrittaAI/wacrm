import { describe, expect, it } from 'vitest';
import { buildClientRows, statusCounts, type ListClient } from './client-list';
import { DEFAULT_COACHING_SETTINGS } from './types';

const settings = { ...DEFAULT_COACHING_SETTINGS, timezone: 'Asia/Kolkata' };
const now = new Date('2026-12-22T06:00:00Z');

function client(id: string, name: string, over: Partial<ListClient> = {}): ListClient {
  return {
    id,
    contact_id: `c-${id}`,
    status: 'active',
    package_name: '12 weeks',
    start_date: '2026-11-01',
    length_weeks: 12,
    end_date: '2027-01-23',
    checkin_weekday: 0,
    checkin_time: '09:00',
    timezone: null,
    goal: null,
    start_weight_kg: '82.0',
    goal_weight_kg: null,
    contact: { id: `c-${id}`, name, phone: '+911234' },
    ...over,
  };
}

describe('buildClientRows', () => {
  it('puts a check-in to review first and works out weight change', () => {
    const rows = buildClientRows(
      {
        clients: [client('a', 'Zara'), client('b', 'Asha')],
        checkins: [
          { id: 's1', client_id: 'a', week_number: 7, status: 'submitted', due_at: '2026-12-20T03:30:00Z', submitted_at: '2026-12-20T05:00:00Z', answers: { weight: 80.2 } },
          { id: 's0', client_id: 'a', week_number: 6, status: 'reviewed', due_at: '2026-12-13T03:30:00Z', submitted_at: '2026-12-13T05:00:00Z', answers: { weight: 81 } },
          { id: 's2', client_id: 'b', week_number: 7, status: 'reviewed', due_at: '2026-12-20T03:30:00Z', submitted_at: '2026-12-20T04:00:00Z', answers: {} },
        ],
        conversations: [{ id: 'conv-b', contact_id: 'c-b', last_inbound_at: '2026-12-21T10:00:00Z', last_reply_at: '2026-12-21T11:00:00Z' }],
        meals: [{ client_id: 'b', log_date: '2026-12-21', taken_at: '2026-12-21T07:00:00Z' }],
      },
      settings,
      now
    );
    expect(rows.map((r) => r.name)).toEqual(['Zara', 'Asha']);
    expect(rows[0]).toMatchObject({ status: 'waiting', reason: 'checkin_to_review', latestWeightKg: 80.2, weightChangeKg: -1.8, week: 8 });
    expect(rows[0].toReview?.id).toBe('s1');
    expect(rows[1]).toMatchObject({ status: 'on_track', conversationId: 'conv-b', mealsLast7Days: 1 });
    expect(rows[1].nextCheckin?.toISOString()).toBe('2026-12-27T03:30:00.000Z');
  });

  it('flags an unanswered message and counts statuses', () => {
    const rows = buildClientRows(
      {
        clients: [client('a', 'Ravi'), client('e', 'Old', { status: 'ended' })],
        checkins: [],
        conversations: [{ id: 'x', contact_id: 'c-a', last_inbound_at: '2026-12-22T05:00:00Z', last_reply_at: null }],
        meals: [],
      },
      settings,
      now
    );
    expect(rows[0]).toMatchObject({ status: 'waiting', reason: 'message_unanswered' });
    expect(rows[1].nextCheckin).toBeNull();
    const counts = statusCounts(rows);
    expect(counts).toMatchObject({ all: 2, current: 1, waiting: 1, ended: 1 });
  });
});
