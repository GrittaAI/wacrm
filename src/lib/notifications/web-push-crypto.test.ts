import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  b64url,
  encryptPushPayload,
  fromB64url,
  generateVapidKeys,
  isValidVapidKeys,
  vapidAuthorization,
} from './web-push-crypto';

describe('encryptPushPayload', () => {
  it('matches the worked example in RFC 8291, Appendix A', () => {
    const body = encryptPushPayload(
      Buffer.from('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      {
        senderPrivateKey: fromB64url('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        salt: fromB64url('DGv6ra1nlYgDCS1FRnbzlw'),
      }
    );
    expect(b64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
    );
  });

  it('can be decrypted by the browser side (fresh keys, round trip)', () => {
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    const auth = crypto.randomBytes(16);
    const text = '{"title":"New lead: Pooja","body":"Hi"}';
    const body = encryptPushPayload(
      Buffer.from(text),
      b64url(ua.getPublicKey()),
      b64url(auth)
    );
    // RFC 8188 header: salt(16) rs(4) idlen(1) keyid(65)
    const salt = body.subarray(0, 16);
    const asPublic = body.subarray(21, 86);
    const shared = ua.computeSecret(asPublic);
    const info = Buffer.concat([
      Buffer.from('WebPush: info\0'),
      ua.getPublicKey(),
      asPublic,
    ]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, info, 32));
    const cek = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
    );
    const nonce = Buffer.from(
      crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
    );
    const record = body.subarray(86);
    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(record.subarray(record.length - 16));
    const plain = Buffer.concat([
      decipher.update(record.subarray(0, record.length - 16)),
      decipher.final(),
    ]);
    // Last record ends with the 0x02 delimiter.
    expect(plain[plain.length - 1]).toBe(2);
    expect(plain.subarray(0, plain.length - 1).toString()).toBe(text);
  });

  it('refuses bad subscription keys and oversized payloads', () => {
    expect(() => encryptPushPayload(Buffer.from('x'), 'AAAA', b64url(crypto.randomBytes(16)))).toThrow();
    const ua = crypto.createECDH('prime256v1');
    ua.generateKeys();
    expect(() =>
      encryptPushPayload(Buffer.alloc(5000), b64url(ua.getPublicKey()), b64url(crypto.randomBytes(16)))
    ).toThrow(/too large/);
  });
});

describe('VAPID', () => {
  it('signs a JWT the push service can verify with the public key', () => {
    const keys = generateVapidKeys();
    expect(isValidVapidKeys(keys)).toBe(true);
    const header = vapidAuthorization(
      'https://fcm.googleapis.com/fcm/send/abc',
      keys,
      'https://crm.grittaai.com',
      1_800_000_000
    );
    expect(header).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    const jwt = /t=([^,]+)/.exec(header)![1];
    const [h, p, s] = jwt.split('.');
    const claims = JSON.parse(fromB64url(p).toString());
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_800_000_000 + 12 * 60 * 60,
      sub: 'https://crm.grittaai.com',
    });
    const pub = fromB64url(keys.publicKey);
    const key = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: b64url(pub.subarray(1, 33)),
        y: b64url(pub.subarray(33)),
      },
      format: 'jwk',
    });
    expect(
      crypto.verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key, dsaEncoding: 'ieee-p1363' },
        fromB64url(s)
      )
    ).toBe(true);
  });

  it('always makes keys of the lengths Web Push needs', () => {
    // About 1 in 256 raw private keys has a leading zero byte.
    for (let i = 0; i < 3000; i++) expect(isValidVapidKeys(generateVapidKeys())).toBe(true);
  });

  it('rejects malformed key pairs', () => {
    expect(isValidVapidKeys(null)).toBe(false);
    expect(isValidVapidKeys({ publicKey: 'abc', privateKey: 'def' })).toBe(false);
  });
});
