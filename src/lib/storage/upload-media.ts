import { getT } from '@/lib/i18n/translate';
import {
  storageObjectPath,
  type ClientUploadArea,
} from '@/lib/storage/object-url';

const t = getT('LibErrors');

/**
 * Browser-side uploads to the private media bucket.
 *
 *   1. POST /api/storage/uploads   the server resolves the caller's
 *      account, checks type and size, and returns a presigned PUT for a
 *      fresh `<accountId>/<area>/<uuid>.<ext>` key;
 *   2. PUT the bytes straight to S3 (content type and length are signed,
 *      so S3 refuses anything other than what was checked);
 *   3. keep the stable app URL (`@/lib/storage/object-url`), never the
 *      presigned one, which expires.
 *
 * Callers never choose a key, so a coach can't write into another
 * coach's prefix.
 */

/** 16 MB: the whatsapp-media area's ceiling (same as the old buckets). */
export const MEDIA_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Per-kind upload ceilings that mirror Meta's WhatsApp Cloud API caps so
 * a file that the bucket would accept (≤16 MB) but Meta would reject is
 * caught client-side BEFORE upload — otherwise it lands in storage as an
 * orphan and the send fails with a confusing 400. Images are Meta's
 * tightest cap at 5 MB; documents are held at the 16 MB area limit
 * (Meta allows 100 MB, but the area — and upload UX — caps lower).
 */
export const MEDIA_MAX_BYTES_BY_KIND = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 16 * 1024 * 1024,
} as const;

export interface UploadAccountMediaResult {
  /**
   * Absolute app URL of the object (`https://<host>/api/storage/files/…`).
   * Absolute because some consumers validate it as an http(s) URL; the
   * server resolves it for WhatsApp by its key, not its host.
   */
  url: string;
  /** Storage key, for `deleteAccountMedia`. */
  key: string;
}

/** File extension for the key: the name's, else none. */
export function extensionOf(fileName: string): string | undefined {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(fileName);
  return m ? m[1].toLowerCase() : undefined;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  return data?.error || fallback;
}

/**
 * Upload a file into one of the caller's account areas. Throws with a
 * user-facing message on any failure; callers toast it.
 *
 * Size validation against feature limits is the caller's job; the server
 * enforces the area's own ceiling regardless.
 */
export async function uploadAccountMedia(
  area: ClientUploadArea,
  file: File,
  fetchImpl: typeof fetch = fetch
): Promise<UploadAccountMediaResult> {
  const res = await fetchImpl('/api/storage/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area,
      contentType: file.type,
      size: file.size,
      ext: extensionOf(file.name),
    }),
  });
  if (res.status === 401) throw new Error(t('upload.notSignedIn'));
  if (!res.ok) {
    throw new Error(await errorMessage(res, t('upload.accountUnresolved')));
  }
  const upload = (await res.json()) as {
    key: string;
    url: string;
    method: 'PUT';
    headers: Record<string, string>;
  };

  const put = await fetchImpl(upload.url, {
    method: upload.method,
    headers: upload.headers,
    body: file,
  });
  if (!put.ok) {
    throw new Error(`Upload failed (${put.status})`);
  }

  const path = storageObjectPath(upload.key, file.name);
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  return { url: new URL(path, origin).href, key: upload.key };
}

/**
 * Delete a previously-uploaded object. Used to GC media that was staged
 * (uploaded) but never sent — a cancelled draft or a failed Meta send —
 * so abandoned attachments don't accumulate. The server only deletes
 * keys under the caller's own account.
 *
 * Best-effort: callers fire-and-forget and swallow errors (a missed
 * delete is a storage nit, not something to surface to the user).
 */
export async function deleteAccountMedia(
  key: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const res = await fetchImpl(storageObjectPath(key), { method: 'DELETE' });
  if (!res.ok) throw new Error(await errorMessage(res, `HTTP ${res.status}`));
}
