import { describe, expect, it } from 'vitest';
import {
  StorageKeyError,
  assertAccountKey,
  newObjectKey,
  parseObjectKey,
  stableObjectId,
} from './keys';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';

describe('newObjectKey', () => {
  it('builds <account>/<area>/<uuid>.<ext>', () => {
    const key = newObjectKey(ACCOUNT, 'avatars', { ext: '.PNG' });
    expect(key).toMatch(new RegExp(`^${ACCOUNT}/avatars/[0-9a-f-]{36}\\.png$`));
    expect(parseObjectKey(key)?.ext).toBe('png');
  });

  it('omits the extension when none is given', () => {
    expect(newObjectKey(ACCOUNT, 'progress-photos', { id: ID })).toBe(
      `${ACCOUNT}/progress-photos/${ID}`
    );
  });

  it('mints a fresh id each time', () => {
    expect(newObjectKey(ACCOUNT, 'avatars')).not.toBe(
      newObjectKey(ACCOUNT, 'avatars')
    );
  });

  it.each([
    ['a non-uuid account', () => newObjectKey('../etc', 'avatars')],
    [
      'an unknown area',
      () => newObjectKey(ACCOUNT, 'secrets' as unknown as 'avatars'),
    ],
    [
      'a path in the ext',
      () => newObjectKey(ACCOUNT, 'avatars', { ext: 'a/b' }),
    ],
    ['a non-uuid id', () => newObjectKey(ACCOUNT, 'avatars', { id: 'x' })],
  ])('refuses %s', (_label, fn) => {
    expect(fn).toThrow(StorageKeyError);
  });
});

describe('parseObjectKey', () => {
  it('round-trips a key', () => {
    expect(parseObjectKey(`${ACCOUNT}/whatsapp-media/${ID}.pdf`)).toEqual({
      accountId: ACCOUNT,
      area: 'whatsapp-media',
      id: ID,
      ext: 'pdf',
    });
  });

  it.each([
    `${ACCOUNT}/whatsapp-media/${ID}.pdf/extra`,
    `/${ACCOUNT}/whatsapp-media/${ID}`,
    `${ACCOUNT}/../${OTHER}/avatars/${ID}`,
    `${ACCOUNT}/chat-media/${ID}`,
    `${ACCOUNT}/avatars/${ID}.PDF`,
    `account-${ACCOUNT}/avatars/${ID}`,
    '',
  ])('rejects %s', (key) => {
    expect(parseObjectKey(key)).toBeNull();
  });
});

describe('assertAccountKey', () => {
  const key = `${ACCOUNT}/avatars/${ID}.png`;

  it('accepts a key of the same account', () => {
    expect(assertAccountKey(ACCOUNT, key).id).toBe(ID);
    expect(assertAccountKey(ACCOUNT, key, 'avatars').area).toBe('avatars');
  });

  it('refuses another account, another area and junk', () => {
    expect(() => assertAccountKey(OTHER, key)).toThrow(/another account/);
    expect(() => assertAccountKey(ACCOUNT, key, 'progress-photos')).toThrow(
      /progress-photos/
    );
    expect(() => assertAccountKey(ACCOUNT, 'avatars/x.png')).toThrow(
      StorageKeyError
    );
  });
});

describe('stableObjectId', () => {
  it('is deterministic, input-sensitive and a valid v8 UUID', () => {
    const a = stableObjectId(ACCOUNT, 'wamid.1');
    expect(a).toBe(stableObjectId(ACCOUNT, 'wamid.1'));
    expect(a).not.toBe(stableObjectId(OTHER, 'wamid.1'));
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(newObjectKey(ACCOUNT, 'whatsapp-media', { id: a })).toContain(a);
  });
});
