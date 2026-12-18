import { describe, expect, it, vi } from 'vitest';
import type { MessageTemplate } from '@/types';
import {
  resolveTemplateMediaLinks,
  withStoredMediaLinks,
  type WhatsAppChannel,
} from './channel';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const STORED = `/api/storage/files/${ACCOUNT}/whatsapp-media/33333333-3333-4333-8333-333333333333.jpg`;

const resolve = vi.fn(
  async (_accountId: string, url: string | null | undefined) =>
    url?.startsWith('/api/storage/files/')
      ? `https://s3.test/signed?for=${encodeURIComponent(url)}`
      : url
) as unknown as Parameters<typeof withStoredMediaLinks>[2];

function fakeChannel() {
  return {
    provider: 'meta',
    supportsTemplates: true,
    sendText: vi.fn(),
    sendMedia: vi.fn<WhatsAppChannel['sendMedia']>(async () => ({
      messageId: 'wamid.1',
    })),
    sendInteractiveButtons: vi.fn(),
    sendInteractiveList: vi.fn(),
    sendTemplate: vi.fn<WhatsAppChannel['sendTemplate']>(async () => ({
      messageId: 'wamid.2',
    })),
    sendReaction: vi.fn(),
    sendTyping: vi.fn(),
  } satisfies WhatsAppChannel;
}

describe('withStoredMediaLinks', () => {
  it('swaps a stored media link for a signed one before sending', async () => {
    const inner = fakeChannel();
    const channel = withStoredMediaLinks(inner, ACCOUNT, resolve);

    await channel.sendMedia({
      to: '1',
      kind: 'image',
      link: STORED,
      caption: 'hi',
    });

    expect(inner.sendMedia).toHaveBeenCalledWith({
      to: '1',
      kind: 'image',
      link: `https://s3.test/signed?for=${encodeURIComponent(STORED)}`,
      caption: 'hi',
    });
    expect(channel.provider).toBe('meta');
  });

  it('leaves outside links alone', async () => {
    const inner = fakeChannel();
    await withStoredMediaLinks(inner, ACCOUNT, resolve).sendMedia({
      to: '1',
      kind: 'document',
      link: 'https://example.com/a.pdf',
    });
    expect(inner.sendMedia).toHaveBeenCalledWith(
      expect.objectContaining({ link: 'https://example.com/a.pdf' })
    );
  });

  it('resolves template header media on the row and the per-send override', async () => {
    const inner = fakeChannel();
    const template = {
      name: 't',
      header_media_url: STORED,
    } as unknown as MessageTemplate;

    await withStoredMediaLinks(inner, ACCOUNT, resolve).sendTemplate({
      to: '1',
      templateName: 't',
      template,
      messageParams: { headerMediaUrl: STORED },
    });

    const sent = inner.sendTemplate.mock.calls[0][0] as unknown as {
      template: MessageTemplate;
      messageParams: { headerMediaUrl: string };
    };
    expect(sent.template.header_media_url).toMatch(/^https:\/\/s3\.test\//);
    expect(sent.messageParams.headerMediaUrl).toMatch(/^https:\/\/s3\.test\//);
    // The caller's row is not mutated.
    expect(template.header_media_url).toBe(STORED);
  });
});

describe('resolveTemplateMediaLinks', () => {
  it('returns what it was given when there is no header media', async () => {
    expect(await resolveTemplateMediaLinks(ACCOUNT, {}, resolve)).toEqual({
      template: undefined,
      messageParams: undefined,
    });
  });
});
