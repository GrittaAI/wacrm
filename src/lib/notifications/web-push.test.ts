import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { isAllowedPushEndpoint, sendOnePush } from './web-push';
import { b64url, generateVapidKeys } from './web-push-crypto';

describe('isAllowedPushEndpoint', () => {
  it('accepts the browser push services', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QGx',
      'https://wns2-pn1p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isAllowedPushEndpoint(url)).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://169.254.169.254/latest/meta-data',
      'https://evil.example/fcm.googleapis.com',
      'https://fcm.googleapis.com.evil.example/x',
      'https://user@fcm.googleapis.com/x',
      'not a url',
    ]) {
      expect(isAllowedPushEndpoint(url)).toBe(false);
    }
  });
});

function subscription(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  return {
    endpoint,
    p256dh: b64url(ua.getPublicKey()),
    auth: b64url(crypto.randomBytes(16)),
  };
}

const payload = {
  id: 'n1',
  title: 'New lead: Pooja',
  body: 'Hi',
  tag: 'c1',
  url: '/inbox?c=c1',
};

describe('sendOnePush', () => {
  const keys = generateVapidKeys();

  it('posts an encrypted, signed request', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await sendOnePush(subscription(), payload, keys, fetchImpl)).toBe('ok');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://fcm.googleapis.com/fcm/send/abc');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers.Authorization).toMatch(/^vapid t=/);
    expect(headers.TTL).toBe('86400');
    // The body is ciphertext, never the plain payload.
    expect(Buffer.from(init.body as Uint8Array).includes('Pooja')).toBe(false);
  });

  it('reports a dropped subscription as gone', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 410 }));
    expect(await sendOnePush(subscription(), payload, keys, fetchImpl)).toBe('gone');
  });

  it('never calls a host outside the push services', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    expect(
      await sendOnePush(subscription('https://evil.example/x'), payload, keys, fetchImpl)
    ).toBe('gone');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('survives a network error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await sendOnePush(subscription(), payload, keys, fetchImpl)).toBe('failed');
  });
});
