import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const platform = vi.hoisted(() => ({
  enabled: true,
  publishToAccount: vi.fn(),
  publishToUser: vi.fn(),
}));

vi.mock('@/server/platform/realtime', () => ({
  isRealtimeConfigured: () => platform.enabled,
  publishToAccount: platform.publishToAccount,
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
  return { db: { from } as unknown as SupabaseClient, from };
}

beforeEach(() => {
  platform.enabled = true;
  platform.publishToAccount.mockResolvedValue({ published: 1, failed: 0 });
  platform.publishToUser.mockResolvedValue({ published: 1, failed: 0 });
});

describe('publishAccountEvent', () => {
  it('publishes to the account', async () => {
    const event = { eventType: 'INSERT' as const, new: { id: 'm1' } as never, old: {} };
    await publishAccountEvent('acc', 'messages', event);
    expect(platform.publishToAccount).toHaveBeenCalledWith('acc', 'messages', [event]);
  });

  it('swallows publish failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    platform.publishToAccount.mockRejectedValue(new Error('down'));
    await expect(
      publishAccountEvent('acc', 'messages', {
        eventType: 'UPDATE',
        new: { id: 'm1' } as never,
        old: {},
      })
    ).resolves.toBeUndefined();
  });

  it('skips empty batches', async () => {
    await publishAccountEvent('acc', 'messages');
    expect(platform.publishToAccount).not.toHaveBeenCalled();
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
    expect(platform.publishToAccount).toHaveBeenCalledWith('acc', 'conversations', [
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
    expect(platform.publishToAccount).toHaveBeenCalledWith('acc', 'reactions', [
      { eventType: 'SNAPSHOT', message_id: 'm1', conversation_id: 'c1', reactions },
    ]);
  });
});
