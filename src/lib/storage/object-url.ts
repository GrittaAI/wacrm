/**
 * App URLs for objects in the private media bucket.
 *
 * The bucket is private, and a presigned S3 URL expires within minutes,
 * so a presigned URL can't be what the database stores. What's stored
 * (`messages.media_url`, `profiles.avatar_url`, template headers, flow
 * nodes) is a stable app URL instead:
 *
 *   https://<app host>/api/storage/files/<accountId>/<area>/<uuid>.<ext>?name=<file name>
 *
 * `GET` on it (src/app/api/storage/files/[...key]/route.ts) checks the
 * caller's session belongs to that account and redirects to a fresh
 * presigned GET; server code that hands media to WhatsApp swaps it for
 * a presigned URL directly (`@/lib/storage/server`). `name` carries the
 * original file name, which the key itself doesn't keep.
 *
 * Pure and dependency-free so both browser and server code can use it.
 */

export const STORAGE_FILES_PATH = '/api/storage/files/';

/** Upload areas the browser may ask for. Mirrors the storage module's areas. */
export type ClientUploadArea = 'avatars' | 'whatsapp-media' | 'progress-photos';

/** Relative app URL for a key, optionally carrying a display file name. */
export function storageObjectPath(key: string, name?: string | null): string {
  const path = `${STORAGE_FILES_PATH}${key}`;
  return name ? `${path}?name=${encodeURIComponent(name)}` : path;
}

function parse(url: string): URL | null {
  try {
    return new URL(url, 'http://app.invalid');
  } catch {
    return null;
  }
}

/**
 * The storage key inside an app storage URL (relative or absolute, any
 * host), or `null` for any other URL. The key is only shaped here, not
 * trusted: the server still checks it against the caller's account.
 */
export function storageKeyFromUrl(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  const parsed = parse(url);
  if (!parsed || !parsed.pathname.startsWith(STORAGE_FILES_PATH)) return null;
  const key = parsed.pathname.slice(STORAGE_FILES_PATH.length);
  // Three plain segments: <account>/<area>/<file>. No dots-only or empty
  // segments, no encoded separators.
  if (!/^[0-9a-f-]{36}\/[a-z-]+\/[0-9a-f-]{36}(\.[a-z0-9]{1,10})?$/.test(key)) {
    return null;
  }
  return key;
}

export function isStorageObjectUrl(url: string | null | undefined): boolean {
  return storageKeyFromUrl(url) !== null;
}

/** The `name` a storage URL carries, or "" when it has none. */
export function storageObjectName(url: string): string {
  if (!isStorageObjectUrl(url)) return '';
  return parse(url)?.searchParams.get('name') ?? '';
}
