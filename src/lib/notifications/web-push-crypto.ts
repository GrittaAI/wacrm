import crypto from 'node:crypto';

/**
 * Web Push without a third-party package: the two pieces of crypto a
 * push service needs, written against the RFCs with Node's own crypto.
 *
 *  - RFC 8291 / RFC 8188 "aes128gcm": the message is encrypted for the
 *    one browser that subscribed, so the push service (Google, Apple,
 *    Mozilla, Microsoft) carries it without being able to read it.
 *  - RFC 8292 VAPID: a short signed token that tells the push service
 *    the message comes from this server (the key the browser was given
 *    when it subscribed).
 *
 * Pure functions, no I/O, so the published RFC test vectors run in the
 * unit tests (web-push-crypto.test.ts).
 */

export function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

export function fromB64url(s: string): Buffer {
  return Buffer.from(s, 'base64url');
}

function hmac(key: Buffer, data: Buffer): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/** One-block HKDF-Expand (the output we need is never over 32 bytes). */
function hkdfExpand(prk: Buffer, info: Buffer, length: number): Buffer {
  return hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, length);
}

/** A P-256 key pair in the forms Web Push uses. */
export interface VapidKeys {
  /** Uncompressed public point (65 bytes), base64url: the browser's applicationServerKey. */
  publicKey: string;
  /** Private scalar d (32 bytes), base64url. */
  privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  // getPrivateKey() drops leading zero bytes (about 1 key in 256 comes
  // back 31 bytes long); Web Push needs the scalar as exactly 32 bytes.
  const d = ecdh.getPrivateKey();
  const privateKey = Buffer.concat([Buffer.alloc(Math.max(0, 32 - d.length)), d]);
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(privateKey),
  };
}

export function isValidVapidKeys(keys: Partial<VapidKeys> | null | undefined): keys is VapidKeys {
  if (!keys?.publicKey || !keys.privateKey) return false;
  try {
    return fromB64url(keys.publicKey).length === 65 && fromB64url(keys.privateKey).length === 32;
  } catch {
    return false;
  }
}

function privateKeyObject(keys: VapidKeys): crypto.KeyObject {
  const pub = fromB64url(keys.publicKey);
  return crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: b64url(pub.subarray(1, 33)),
      y: b64url(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

/**
 * The Authorization header for one push request (RFC 8292). `aud` is the
 * push service's origin; the token is good for 12 hours (the limit is 24).
 */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): string {
  const aud = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64url(
    Buffer.from(JSON.stringify({ aud, exp: nowSeconds + 12 * 60 * 60, sub: subject }))
  );
  const unsigned = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), {
    key: privateKeyObject(keys),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Test seam: fixed sender key and salt instead of fresh random ones. */
export interface EncryptOverrides {
  senderPrivateKey?: Buffer;
  salt?: Buffer;
}

/**
 * Encrypt `plaintext` for one subscription (RFC 8291, a single aes128gcm
 * record). `p256dh` and `auth` are the subscription's keys, base64url.
 * Returns the request body, ready to POST with Content-Encoding: aes128gcm.
 */
export function encryptPushPayload(
  plaintext: Buffer,
  p256dh: string,
  auth: string,
  overrides: EncryptOverrides = {}
): Buffer {
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('bad p256dh key');
  if (authSecret.length < 16) throw new Error('bad auth secret');
  // One record of at most 4096 bytes: plaintext + 1 delimiter + 16 tag.
  if (plaintext.length > 4096 - 17 - 86) throw new Error('push payload too large');

  const ecdh = crypto.createECDH('prime256v1');
  if (overrides.senderPrivateKey) ecdh.setPrivateKey(overrides.senderPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const salt = overrides.salt ?? crypto.randomBytes(16);

  // RFC 8291 section 3.4.
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);
  // RFC 8188 section 2.2.
  const prk = hmac(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}
