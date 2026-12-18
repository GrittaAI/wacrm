import 'server-only';

import {
  createDownloadUrl,
  getObject,
  newObjectKey,
  putObject,
  stableObjectId,
  type StoredObject,
} from '@/server/platform/storage';
import {
  storageKeyFromUrl,
  storageObjectName,
  storageObjectPath,
} from '@/lib/storage/object-url';

/**
 * Server-side glue between app storage URLs (`@/lib/storage/object-url`)
 * and the storage platform module. Everything takes the account the
 * server already resolved; a URL that points into another account is
 * refused by the platform module, never fetched.
 */

/**
 * How long a link handed to WhatsApp stays valid. Meta (and WAHA)
 * download the media while accepting the send, so minutes would do; an
 * hour covers a slow retry inside one send without leaving a long-lived
 * public link behind.
 */
export const OUTBOUND_LINK_SECONDS = 60 * 60;

/**
 * The URL WhatsApp should fetch for `url`. App storage URLs become a
 * presigned GET for the account's object; any other URL (a link pasted
 * into a template, an API caller's own https URL) passes through as is.
 */
export async function resolveOutboundMediaLink(
  accountId: string,
  url: string
): Promise<string>;
export async function resolveOutboundMediaLink(
  accountId: string,
  url: string | null | undefined
): Promise<string | null | undefined>;
export async function resolveOutboundMediaLink(
  accountId: string,
  url: string | null | undefined
): Promise<string | null | undefined> {
  const key = storageKeyFromUrl(url);
  if (!key) return url;
  const name = storageObjectName(url!);
  return createDownloadUrl({
    accountId,
    key,
    expiresIn: OUTBOUND_LINK_SECONDS,
    ...(name ? { filename: name } : {}),
  });
}

/**
 * Bytes of the object behind an app storage URL, or `null` when `url`
 * isn't one (the caller then fetches it like any other URL) or the
 * object is gone. Throws `StorageKeyError` for another account's key.
 */
export async function readStoredMedia(
  accountId: string,
  url: string
): Promise<StoredObject | null> {
  const key = storageKeyFromUrl(url);
  if (!key) return null;
  return getObject({ accountId, key });
}

/**
 * Store inbound WhatsApp media for `accountId` under a key derived from
 * Meta's media id, so a redelivered webhook overwrites the same object
 * instead of leaving a copy. Returns the app URL to keep on the message.
 */
export async function storeInboundMedia(input: {
  accountId: string;
  mediaId: string;
  body: Uint8Array;
  contentType: string;
  ext?: string;
  /** Download name the URL carries (`?name=`). */
  displayName?: string;
}): Promise<string> {
  const key = newObjectKey(input.accountId, 'whatsapp-media', {
    id: stableObjectId(input.accountId, 'whatsapp-inbound', input.mediaId),
    ext: input.ext,
  });
  await putObject({
    accountId: input.accountId,
    key,
    body: input.body,
    contentType: input.contentType,
  });
  return storageObjectPath(key, input.displayName);
}
