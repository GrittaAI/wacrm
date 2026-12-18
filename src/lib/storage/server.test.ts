import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  createDownloadUrl: vi.fn(
    async (input: { key: string }) => `https://s3.test/${input.key}?sig`
  ),
  getObject: vi.fn(),
  putObject: vi.fn(async () => {}),
}));

vi.mock('@/server/platform/storage', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('@/server/platform/storage')>();
  return { ...real, ...storage };
});

import {
  OUTBOUND_LINK_SECONDS,
  readStoredMedia,
  resolveOutboundMediaLink,
  storeInboundMedia,
} from './server';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const KEY = `${ACCOUNT}/whatsapp-media/33333333-3333-4333-8333-333333333333.pdf`;

beforeEach(() => vi.clearAllMocks());

describe('resolveOutboundMediaLink', () => {
  it('presigns an app storage URL for the account, carrying its name', async () => {
    const link = await resolveOutboundMediaLink(
      ACCOUNT,
      `https://crm.example.com/api/storage/files/${KEY}?name=offer.pdf`
    );
    expect(link).toBe(`https://s3.test/${KEY}?sig`);
    expect(storage.createDownloadUrl).toHaveBeenCalledWith({
      accountId: ACCOUNT,
      key: KEY,
      expiresIn: OUTBOUND_LINK_SECONDS,
      filename: 'offer.pdf',
    });
  });

  it('passes any other URL through untouched', async () => {
    expect(
      await resolveOutboundMediaLink(ACCOUNT, 'https://cdn.example.com/a.jpg')
    ).toBe('https://cdn.example.com/a.jpg');
    expect(await resolveOutboundMediaLink(ACCOUNT, null)).toBeNull();
    expect(storage.createDownloadUrl).not.toHaveBeenCalled();
  });
});

describe('readStoredMedia', () => {
  it('reads only app storage URLs', async () => {
    storage.getObject.mockResolvedValueOnce({
      body: new Uint8Array([1]),
      size: 1,
    });
    expect(await readStoredMedia(ACCOUNT, `/api/storage/files/${KEY}`)).toEqual(
      {
        body: new Uint8Array([1]),
        size: 1,
      }
    );
    expect(storage.getObject).toHaveBeenCalledWith({
      accountId: ACCOUNT,
      key: KEY,
    });
    expect(
      await readStoredMedia(ACCOUNT, 'https://example.com/x.pdf')
    ).toBeNull();
    expect(storage.getObject).toHaveBeenCalledTimes(1);
  });
});

describe('storeInboundMedia', () => {
  it('writes to a key derived from the media id and returns the app URL', async () => {
    const input = {
      accountId: ACCOUNT,
      mediaId: '1234567890',
      body: new Uint8Array([1, 2]),
      contentType: 'image/jpeg',
      ext: 'jpg',
      displayName: 'whatsapp-image-1.jpg',
    };
    const first = await storeInboundMedia(input);
    const second = await storeInboundMedia(input);

    expect(first).toBe(second);
    expect(first).toMatch(
      new RegExp(
        `^/api/storage/files/${ACCOUNT}/whatsapp-media/[0-9a-f-]{36}\\.jpg\\?name=whatsapp-image-1\\.jpg$`
      )
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: ACCOUNT, contentType: 'image/jpeg' })
    );
  });
});
