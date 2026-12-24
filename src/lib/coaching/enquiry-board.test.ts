import { describe, expect, it } from 'vitest';
import { buildEnquiryBoard, type BoardStage } from './enquiry-board';

const stages: BoardStage[] = [
  ['new', 0], ['replied', 1], ['call_booked', 2], ['payment_pending', 3], ['won', 4], ['lost', 5],
].map(([key, position]) => ({ id: `s-${key}`, name: String(key), color: '#000', position: Number(position), stage_key: String(key) }));
const now = new Date('2026-12-22T12:00:00Z');
const monthStart = new Date('2026-12-01T00:00:00Z');

describe('buildEnquiryBoard', () => {
  it('keeps the team\'s order and counts the month', () => {
    const { columns, summary } = buildEnquiryBoard(
      {
        stages,
        deals: [
          { id: 'd1', stage_id: 's-new', contact_id: 'c1', title: 'A', position: 1024, created_at: '2026-12-22T09:00:00Z', contact: { id: 'c1', name: 'Asha', phone: '+91' } },
          { id: 'd2', stage_id: 's-new', contact_id: 'c2', title: 'B', position: 2048, created_at: '2026-12-20T09:00:00Z', contact: { id: 'c2', name: 'Bilal', phone: '+92' } },
          { id: 'd3', stage_id: 's-won', contact_id: 'c3', title: 'C', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-12-05T00:00:00Z', contact: { id: 'c3', name: 'Chen', phone: null } },
          { id: 'd4', stage_id: 's-lost', contact_id: 'c4', title: 'D', lost_reason: 'price', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-05T00:00:00Z' },
          { id: 'd5', stage_id: 's-lost', contact_id: 'c5', title: 'E', lost_reason: 'bogus', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' },
        ],
        conversations: [
          { id: 'v1', contact_id: 'c1', last_inbound_at: '2026-12-22T11:30:00Z', last_reply_at: null, last_message_at: '2026-12-22T11:30:00Z', last_message_text: 'Hi, price?' },
          { id: 'v2', contact_id: 'c2', last_inbound_at: '2026-12-20T09:00:00Z', last_reply_at: null, last_message_at: '2026-12-20T09:00:00Z' },
        ],
        clients: new Map([['c3', 'client-3']]),
      },
      now,
      monthStart
    );
    expect(columns.map((c) => c.key)).toEqual(['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost']);
    // A dragged order wins over waiting time: Asha was put on top though Bilal waits longer.
    expect(columns[0].cards.map((c) => [c.name, c.wait.level])).toEqual([['Asha', 'fresh'], ['Bilal', 'overdue']]);
    expect(columns[0].cards[0]).toMatchObject({ conversationId: 'v1', lastMessageText: 'Hi, price?', position: 1024 });
    expect(columns[4].cards[0]).toMatchObject({ clientId: 'client-3', wait: { level: 'none' } });
    // d4 closed more than 30 days ago is hidden; d5's unknown reason reads as none.
    expect(columns[5].cards.map((c) => [c.dealId, c.lostReason])).toEqual([['d5', null]]);
    expect(summary).toEqual({ waiting: 2, wonThisMonth: 1, lostThisMonth: 1 });
  });

  it('puts cards without a saved place last, newest first', () => {
    const { columns } = buildEnquiryBoard(
      {
        stages,
        deals: [
          { id: 'old', stage_id: 's-new', contact_id: null, title: 'Old', created_at: '2026-12-01T00:00:00Z' },
          { id: 'placed', stage_id: 's-new', contact_id: null, title: 'Placed', position: 5, created_at: '2026-11-01T00:00:00Z' },
          { id: 'new', stage_id: 's-new', contact_id: null, title: 'New', created_at: '2026-12-02T00:00:00Z' },
        ],
        conversations: [],
        clients: new Map(),
      },
      now,
      monthStart
    );
    expect(columns[0].cards.map((c) => c.dealId)).toEqual(['placed', 'new', 'old']);
  });
});
