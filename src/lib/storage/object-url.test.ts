import { describe, expect, it } from 'vitest';
import {
  isStorageObjectUrl,
  storageKeyFromUrl,
  storageObjectName,
  storageObjectPath,
} from './object-url';

const KEY =
  '11111111-1111-4111-8111-111111111111/avatars/33333333-3333-4333-8333-333333333333.png';

describe('object URLs', () => {
  it('round-trips a key and a name through relative and absolute URLs', () => {
    const path = storageObjectPath(KEY, 'my photo.png');
    expect(path).toBe(`/api/storage/files/${KEY}?name=my%20photo.png`);
    expect(storageKeyFromUrl(path)).toBe(KEY);
    expect(storageKeyFromUrl(`https://crm.example.com${path}`)).toBe(KEY);
    expect(storageObjectName(path)).toBe('my photo.png');
    expect(storageObjectPath(KEY)).toBe(`/api/storage/files/${KEY}`);
  });

  it.each([
    null,
    '',
    '/api/whatsapp/media/123',
    'https://x.supabase.co/storage/v1/object/public/chat-media/a/1-p.png',
    `/api/storage/files/${KEY}/extra`,
    '/api/storage/files/../../etc/passwd',
    '/api/storage/files/11111111-1111-4111-8111-111111111111%2Favatars%2Fx',
  ])('is not a storage URL: %s', (url) => {
    expect(storageKeyFromUrl(url)).toBeNull();
    expect(isStorageObjectUrl(url)).toBe(false);
  });

  it('has no name for a foreign URL', () => {
    expect(storageObjectName('https://example.com/a.png?name=x.png')).toBe('');
  });
});
