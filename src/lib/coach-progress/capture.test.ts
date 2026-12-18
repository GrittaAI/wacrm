import { describe, expect, it, vi } from 'vitest';

import {
  captureInboundProgressMedia,
  planProgressCapture,
  type InboundProgressMedia,
  type ProgressMediaStore,
  type ProgressRepository,
} from './capture';
import { DEFAULT_PROGRESS_SETTINGS, type ProgressSettings } from './types';

const settings = (over: Partial<ProgressSettings> = {}): ProgressSettings => ({
  ...DEFAULT_PROGRESS_SETTINGS,
  clientTagNames: ['client'],
  captionKeywords: ['progress'],
  ...over,
});

const message = (
  over: Partial<InboundProgressMedia> = {}
): InboundProgressMedia => ({
  accountId: 'acc-1',
  contactId: 'contact-1',
  messageId: 'msg-1',
  messageType: 'image',
  mediaUrl: 'https://cdn.example/photo.jpg',
  mimeType: 'image/jpeg',
  caption: null,
  // 01:30 on the 5th in India.
  receivedAt: new Date('2026-12-04T20:00:00Z'),
  ...over,
});

function repo(
  over: {
    settings?: ProgressSettings;
    tags?: string[];
    added?: boolean;
  } = {}
) {
  return {
    loadSettings: vi.fn(async () => over.settings ?? settings()),
    contactTagNames: vi.fn(async () => over.tags ?? ['client']),
    ensureEntry: vi.fn(async () => 'entry-1'),
    addMedia: vi.fn(async () => over.added ?? true),
  } satisfies ProgressRepository;
}

describe('planProgressCapture', () => {
  it('files a client’s photo under the local day', () => {
    expect(planProgressCapture(message(), settings(), ['client'])).toEqual({
      capture: true,
      match: { matched: true, reason: 'client_tag' },
      entryDate: '2026-12-05',
      kind: 'image',
    });
  });

  it('uses the account’s timezone', () => {
    const plan = planProgressCapture(message(), settings({ timezone: 'UTC' }), [
      'client',
    ]);
    expect(plan).toMatchObject({ capture: true, entryDate: '2026-12-04' });
  });

  it('marks videos as video', () => {
    expect(
      planProgressCapture(message({ messageType: 'video' }), settings(), [
        'client',
      ])
    ).toMatchObject({ kind: 'video' });
  });

  it('does not capture when no rule matches', () => {
    expect(planProgressCapture(message(), settings(), [])).toEqual({
      capture: false,
      match: { matched: false, reason: 'no_rule_matched' },
    });
  });
});

describe('captureInboundProgressMedia', () => {
  it('stores the media and attaches it to that day’s entry', async () => {
    const r = repo();
    const store: ProgressMediaStore = {
      store: vi.fn(async () => ({ key: 'account-acc-1/progress/1.jpg' })),
    };
    const result = await captureInboundProgressMedia(
      message({ caption: 'day 1' }),
      { repo: r, mediaStore: store }
    );
    expect(result).toEqual({
      status: 'captured',
      entryId: 'entry-1',
      entryDate: '2026-12-05',
    });
    expect(store.store).toHaveBeenCalledWith({
      accountId: 'acc-1',
      contactId: 'contact-1',
      sourceUrl: 'https://cdn.example/photo.jpg',
      mimeType: 'image/jpeg',
    });
    expect(r.ensureEntry).toHaveBeenCalledWith({
      accountId: 'acc-1',
      contactId: 'contact-1',
      entryDate: '2026-12-05',
      source: 'whatsapp',
    });
    expect(r.addMedia).toHaveBeenCalledWith({
      accountId: 'acc-1',
      entryId: 'entry-1',
      storageKey: 'account-acc-1/progress/1.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      caption: 'day 1',
      takenAt: '2026-12-04T20:00:00.000Z',
      messageId: 'msg-1',
    });
  });

  it('defaults to the message URL as the key', async () => {
    const r = repo();
    await captureInboundProgressMedia(message(), { repo: r });
    expect(r.addMedia).toHaveBeenCalledWith(
      expect.objectContaining({ storageKey: 'https://cdn.example/photo.jpg' })
    );
  });

  it('skips text and stickers without touching the database', async () => {
    const r = repo();
    for (const messageType of ['text', 'sticker', 'document', 'audio']) {
      expect(
        await captureInboundProgressMedia(message({ messageType }), { repo: r })
      ).toEqual({ status: 'skipped', reason: 'not_media' });
    }
    expect(
      await captureInboundProgressMedia(message({ mediaUrl: null }), {
        repo: r,
      })
    ).toEqual({ status: 'skipped', reason: 'not_media' });
    expect(r.loadSettings).not.toHaveBeenCalled();
  });

  it('skips when the account turned capture off', async () => {
    const r = repo({ settings: settings({ enabled: false }) });
    expect(await captureInboundProgressMedia(message(), { repo: r })).toEqual({
      status: 'skipped',
      reason: 'disabled',
    });
    expect(r.contactTagNames).not.toHaveBeenCalled();
  });

  it('skips non-clients without a keyword, and files them with one', async () => {
    const r = repo({ tags: [] });
    expect(await captureInboundProgressMedia(message(), { repo: r })).toEqual({
      status: 'skipped',
      reason: 'no_rule_matched',
    });
    expect(r.ensureEntry).not.toHaveBeenCalled();
    expect(
      await captureInboundProgressMedia(message({ caption: 'Progress!' }), {
        repo: r,
      })
    ).toMatchObject({ status: 'captured' });
  });

  it('skips when the store refuses, before creating an entry', async () => {
    const r = repo();
    const store: ProgressMediaStore = { store: vi.fn(async () => null) };
    expect(
      await captureInboundProgressMedia(message(), {
        repo: r,
        mediaStore: store,
      })
    ).toEqual({ status: 'skipped', reason: 'store_failed' });
    expect(r.ensureEntry).not.toHaveBeenCalled();
  });

  it('reports a redelivered message as a duplicate', async () => {
    const r = repo({ added: false });
    expect(await captureInboundProgressMedia(message(), { repo: r })).toEqual({
      status: 'duplicate',
      entryId: 'entry-1',
    });
  });
});
