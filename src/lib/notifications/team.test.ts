import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/realtime/server', () => ({ publishNotificationEvent: vi.fn() }));

import {
  FLUSH_MAX_AGE_MS,
  freshRows,
  inboundRecipients,
  type TeamMember,
} from './team';

const members: TeamMember[] = [
  { user_id: 'owner', account_role: 'owner' },
  { user_id: 'admin', account_role: 'admin' },
  { user_id: 'agent', account_role: 'agent' },
  { user_id: 'viewer', account_role: 'viewer' },
];

describe('inboundRecipients', () => {
  it('notifies the assigned agent and every owner and admin', () => {
    expect(inboundRecipients(members, 'agent')).toEqual([
      'agent',
      'owner',
      'admin',
    ]);
  });

  it('lists an assigned admin once', () => {
    expect(inboundRecipients(members, 'admin')).toEqual(['admin', 'owner']);
  });

  it('notifies owners and admins when nobody is assigned', () => {
    expect(inboundRecipients(members, null)).toEqual(['owner', 'admin']);
  });

  it('falls back to owners and admins when the assignee left the team', () => {
    expect(inboundRecipients(members, 'gone')).toEqual(['owner', 'admin']);
  });

  it('never notifies a viewer, even one somehow assigned', () => {
    expect(inboundRecipients(members, 'viewer')).toEqual(['owner', 'admin']);
  });

  it('skips the person who caused the event', () => {
    expect(inboundRecipients(members, null, 'owner')).toEqual(['admin']);
    expect(inboundRecipients(members, 'agent', 'agent')).toEqual([
      'owner',
      'admin',
    ]);
  });
});

describe('freshRows', () => {
  it('drops rows older than the flush window', () => {
    const now = Date.parse('2026-12-20T10:00:00Z');
    const rows = [
      { id: 'new', created_at: new Date(now - 1000).toISOString() },
      {
        id: 'old',
        created_at: new Date(now - FLUSH_MAX_AGE_MS - 1).toISOString(),
      },
      { id: 'bad', created_at: 'not a date' },
    ];
    expect(freshRows(rows, now).map((r) => r.id)).toEqual(['new']);
  });
});
