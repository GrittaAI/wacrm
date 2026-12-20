import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataClient } from '@/lib/data';

const platform = vi.hoisted(() => ({
  enabled: true,
  publishToAccount: vi.fn(),
  publishToConversation: vi.fn(),
  publishToUser: vi.fn(),
}));

vi.mock('@/server/platform/realtime', () => ({
  isRealtimeConfigured: () => platform.enabled,
  publishToAccount: platform.publishToAccount,
  publishToConversation: platform.publishToConversation,
  publishToUser: platform.publishToUser,
}));

import {
  publishAccountEvent,
  publishConversationRow,
  publishNotificationEvent,
  publishReactionsSnapshot,
} from './server';

function fakeDb(result: { data: unknown; error: unknown }) {
  const from = vi.fn(() => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: async () => result,
      then: (resolve: (r: unknown) => unknown) => resolve(result),
    };
    return builder;
  });
  return { db: { from } as unknown as DataClient, from };
}

beforeEach(() => {
  vi.clearAllMocks();
  platform.enabled = true;
  platform.publishToConversation.mockResolvedValue({ published: 1, failed: 0 });
  platform.publishToAccount.mockResolvedValue({ published: 1, failed: 0 });
  platform.publishToUser.mockResolvedValue({ published: 1, failed: 0 });
});

describe('publishAccountEvent', () => {
  it('sends messages only to their conversation\'s audience, grouped', async () => {
    const m1 = { eventType: 'INSERT' as const, new: { id: 'm1', conversation_id: 'c1' } as never, old: {} };
    const m2 = { eventType: 'UPDATE' as const, new: { id: 'm2', conversation_id: 'c2' } as never, old: {} };
    const m3 = { eventType: 'UPDATE' as const, new: { id: 'm3', conversation_id: 'c1' } as never, old: {} };
    await publishAccountEvent('acc', 'messages', m1, m2, m3);
    expect(platform.publishToAccount).not.toHaveBeenCalled();
    expect(platform.publishToConversation).toHaveBeenCalledWith('acc', 'c1', 'messages', [m1, m3]);
    expect(platform.publishToConversation).toHaveBeenCalledWith('acc', 'c2', 'messages', [m2]);
  });

  it('drops a conversation event it can\'t place rather than sending it to everyone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await publishAccountEvent('acc', 'messages', {
      eventType: 'INSERT',
      new: { id: 'm1' } as never,
      old: {},
    });
    expect(platform.publishToAccount).not.toHaveBeenCalled();
    expect(platform.publishToConversation).not.toHaveBeenCalled();
  });

  it('sends presence to the whole account', async () => {
    const event = {
      eventType: 'UPDATE' as const,
      new: { user_id: 'u1', account_id: 'acc', status: 'online', last_seen_at: 'now' } as never,
      old: {},
    };
    await publishAccountEvent('acc', 'presence', event);
    expect(platform.publishToAccount).toHaveBeenCalledWith('acc', 'presence', [event]);
  });

  it('swallows publish failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    platform.publishToConversation.mockRejectedValue(new Error('down'));
    await expect(
      publishAccountEvent('acc', 'messages', {
        eventType: 'UPDATE',
        new: { id: 'm1', conversation_id: 'c1' } as never,
        old: {},
      })
    ).resolves.toBeUndefined();
  });

  it('skips empty batches', async () => {
    await publishAccountEvent('acc', 'messages');
    expect(platform.publishToAccount).not.toHaveBeenCalled();
    expect(platform.publishToConversation).not.toHaveBeenCalled();
  });
});

describe('publishNotificationEvent', () => {
  it('goes to the recipient only', async () => {
    const event = { eventType: 'INSERT' as const, new: { id: 'n1' } as never, old: {} };
    await publishNotificationEvent('user-1', event);
    expect(platform.publishToUser).toHaveBeenCalledWith('user-1', 'notifications', [event]);
  });
});

describe('publishConversationRow', () => {
  it('re-reads the row and publishes it whole', async () => {
    const row = { id: 'c1', unread_count: 3 };
    const { db } = fakeDb({ data: row, error: null });
    await publishConversationRow(db, 'acc', 'c1');
    expect(platform.publishToConversation).toHaveBeenCalledWith('acc', 'c1', 'conversations', [
      { eventType: 'UPDATE', new: row, old: { id: 'c1' } },
    ]);
  });

  it('does no query while realtime is off', async () => {
    platform.enabled = false;
    const { db, from } = fakeDb({ data: null, error: null });
    await publishConversationRow(db, 'acc', 'c1');
    expect(from).not.toHaveBeenCalled();
  });
});

describe('publishReactionsSnapshot', () => {
  it('publishes every reaction of the message', async () => {
    const reactions = [{ id: 'r1', message_id: 'm1' }];
    const { db } = fakeDb({ data: reactions, error: null });
    await publishReactionsSnapshot(db, 'acc', 'm1', 'c1');
    expect(platform.publishToConversation).toHaveBeenCalledWith('acc', 'c1', 'reactions', [
      { eventType: 'SNAPSHOT', message_id: 'm1', conversation_id: 'c1', reactions },
    ]);
  });
});
