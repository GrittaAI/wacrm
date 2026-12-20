import { describe, expect, it } from 'vitest';
import { LIVE_DEDUPE_WINDOW_MS, NO_ALERT, planLiveAlert } from './live-alerts';

const NOW = Date.parse('2026-12-20T10:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'n1',
  account_id: 'acc',
  conversation_id: 'c1',
  read_at: undefined,
  created_at: '2026-12-20T10:00:00Z',
  ...over,
});
const ctx = (over: Record<string, unknown> = {}) => ({
  accountId: 'acc',
  documentVisible: true,
  documentFocused: true,
  viewingConversationId: null,
  seen: new Map<string, number>(),
  now: NOW,
  ...over,
});

describe('planLiveAlert', () => {
  it('shows a toast only while the user is on the tab', () => {
    expect(planLiveAlert(row(), ctx())).toEqual({
      toast: true,
      desktop: false,
    });
  });

  it("also sends a desktop alert when the window isn't focused", () => {
    expect(planLiveAlert(row(), ctx({ documentFocused: false }))).toEqual({
      toast: true,
      desktop: true,
    });
  });

  it('sends only a desktop alert when the tab is hidden', () => {
    expect(
      planLiveAlert(
        row(),
        ctx({ documentVisible: false, documentFocused: false })
      )
    ).toEqual({ toast: false, desktop: true });
  });

  it('stays quiet for the conversation already open on screen', () => {
    expect(planLiveAlert(row(), ctx({ viewingConversationId: 'c1' }))).toEqual(
      NO_ALERT
    );
    // ...but not when that tab is in the background.
    expect(
      planLiveAlert(
        row(),
        ctx({ viewingConversationId: 'c1', documentVisible: false })
      )
    ).toEqual({ toast: false, desktop: true });
  });

  it('ignores read rows and other accounts', () => {
    expect(
      planLiveAlert(row({ read_at: '2026-12-20T10:00:01Z' }), ctx())
    ).toEqual(NO_ALERT);
    expect(planLiveAlert(row({ account_id: 'other' }), ctx())).toEqual(
      NO_ALERT
    );
    expect(planLiveAlert(row(), ctx({ accountId: null }))).toEqual(NO_ALERT);
  });

  it('dedupes a replayed event but alerts again for a refreshed row', () => {
    const seen = new Map<string, number>();
    expect(planLiveAlert(row(), ctx({ seen })).toast).toBe(true);
    expect(planLiveAlert(row(), ctx({ seen }))).toEqual(NO_ALERT);
    expect(
      planLiveAlert(row({ created_at: '2026-12-20T10:00:30Z' }), ctx({ seen }))
        .toast
    ).toBe(true);
  });

  it('forgets keys after the dedupe window', () => {
    const seen = new Map<string, number>();
    planLiveAlert(row(), ctx({ seen }));
    expect(
      planLiveAlert(row(), ctx({ seen, now: NOW + LIVE_DEDUPE_WINDOW_MS + 1 }))
        .toast
    ).toBe(true);
    expect(seen.size).toBe(1);
  });
});
