import { downloadMedia } from "./meta-api";
import { extensionForMime } from "@/lib/media/filename";
import { MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";
import { storeInboundMedia } from "@/lib/storage/server";
import { AREA_POLICIES } from "@/server/platform/storage";

/**
 * Copies inbound WhatsApp media into the account's `whatsapp-media`
 * storage area so it outlives Meta's retention window (issue #466).
 *
 * Meta deletes media roughly 30 days after receipt. Before this, the
 * webhook stored only a pointer — `/api/whatsapp/media/<mediaId>` — and
 * the proxy route behind it re-fetched from Meta on every single view,
 * so an attachment quietly became unviewable a month after it arrived.
 * Outbound media never had the problem: the composer uploads to the
 * same area and stores a durable app storage URL. This puts inbound on
 * the same footing.
 *
 * Everything here is BEST EFFORT and returns `null` rather than
 * throwing. The caller is the Meta webhook, and a webhook that starts
 * failing is worse than an attachment that expires: Meta retries the
 * delivery, which re-runs contact creation, flows, automations and AI
 * replies. On any failure — oversized file, a MIME type the area doesn't
 * take, storage outage — the caller keeps the proxy URL, which still
 * works for as long as Meta holds the bytes.
 */

/** Writes one inbound object and returns its app URL. Injected in tests. */
export type MirrorStore = typeof storeInboundMedia;

export interface MirrorInboundMediaArgs {
  /** Tenant: the object goes under this account's prefix. */
  accountId: string;
  /** Meta's media id. Makes the object key deterministic. */
  mediaId: string;
  /** Short-lived CDN URL from `getMediaUrl`. */
  downloadUrl: string;
  accessToken: string;
  /** Meta's `mime_type` for the media. */
  mimeType?: string | null;
  /** Meta's `file_size`, when it gave us one — lets us skip before downloading. */
  fileSize?: number | null;
  /** `document.filename`, when the sender's client supplied one. */
  fileName?: string | null;
  /** Meta's message timestamp (epoch SECONDS) — keeps download names distinct. */
  messageTimestamp?: string | number | null;
  /** Injected in tests. */
  download?: typeof downloadMedia;
  /** Injected in tests. */
  store?: MirrorStore;
}

/**
 * Lower-case a MIME type and drop its parameters, so `audio/ogg;
 * codecs=opus` — which is what Meta actually sends for a voice note —
 * is matched against the area's allow-list as plain `audio/ogg`.
 * Returns null for anything unusable.
 */
export function normalizeMimeType(value?: string | null): string | null {
  if (!value) return null;
  const base = value.split(";")[0].trim().toLowerCase();
  return base.includes("/") ? base : null;
}

/**
 * Coarse noun for a MIME type, used to build a readable download name.
 * Deliberately matches the `content_type` vocabulary in the UI rather
 * than the MIME top-level (`application/*` reads as "document").
 */
function kindForMime(mimeType: string | null): string {
  if (!mimeType) return "file";
  const [top] = mimeType.split("/");
  if (top === "image" || top === "video" || top === "audio") return top;
  if (top === "text" || top === "application") return "document";
  return "file";
}

/**
 * The download name an inbound object's URL carries (`?name=`). Pure,
 * so the naming rules can be tested without storage.
 *
 * The object key itself is `<account>/whatsapp-media/<uuid>.<ext>`, with
 * the uuid derived from Meta's media id, so a redelivery rewrites the
 * same object; this name is only what the agent's browser saves.
 */
export function mirrorFileName(args: {
  mediaId: string;
  mimeType: string | null;
  fileName?: string | null;
  messageTimestamp?: string | number | null;
}): string {
  const { mediaId, mimeType, fileName, messageTimestamp } = args;
  const ext = extensionForMime(mimeType);

  // A document's own name is the best download name there is, so keep
  // it. Strip any directory part and its extension: we'd rather the
  // extension come from the MIME type than from a sender-controlled
  // string.
  const stem = (fileName ?? "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.[^.]+$/, "")
    .trim();
  if (stem) return `${stem.slice(0, 60)}.${ext}`;

  // Otherwise synthesise. The message timestamp is in the name so that
  // saving two photos out of one thread doesn't produce two files with
  // the same name — and it's Meta's timestamp, not the clock, so the
  // name stays the same across a redelivery. Without a timestamp the
  // media id keeps two names apart.
  const kind = kindForMime(mimeType);
  const stamp = String(messageTimestamp ?? "").replace(/\D/g, "");
  return `whatsapp-${kind}-${stamp || mediaId}.${ext}`;
}

/**
 * Download the bytes from Meta and put them in the account's storage.
 *
 * @returns the durable app storage URL, or `null` if the mirror was skipped
 *          or failed — in which case the caller must fall back to the
 *          proxy URL.
 */
export async function mirrorInboundMedia(
  args: MirrorInboundMediaArgs,
): Promise<string | null> {
  const {
    accountId,
    mediaId,
    downloadUrl,
    accessToken,
    mimeType,
    fileSize,
    fileName,
    messageTimestamp,
    download = downloadMedia,
    store = storeInboundMedia,
  } = args;

  const normalizedMime = normalizeMimeType(mimeType);

  // Skip oversized media BEFORE spending the transfer. The area's
  // ceiling is 16 MB, and Meta
  // allows documents up to 100 MB, so this is a real case rather than a
  // defensive one.
  if (typeof fileSize === "number" && fileSize > MEDIA_MAX_BYTES) {
    console.warn(
      `[mirror-media] skipping ${mediaId}: ${fileSize} bytes exceeds the ${MEDIA_MAX_BYTES}-byte storage limit`,
    );
    return null;
  }

  try {
    const { buffer, contentType } = await download({ downloadUrl, accessToken });

    // Meta's `file_size` is advisory; the transfer is the truth. Check
    // again so an understated size can't push an oversized object into
    // storage.
    if (buffer.byteLength > MEDIA_MAX_BYTES) {
      console.warn(
        `[mirror-media] skipping ${mediaId}: downloaded ${buffer.byteLength} bytes, over the ${MEDIA_MAX_BYTES}-byte storage limit`,
      );
      return null;
    }

    // Meta's metadata MIME wins over the CDN response header: it's what
    // the message row records, so mirroring it keeps `media_type` and
    // the stored object describing the same thing.
    const uploadType =
      normalizedMime ??
      normalizeMimeType(contentType) ??
      "application/octet-stream";

    // Same allow-list browser uploads get (it mirrors the old bucket's,
    // migration 039). A document can be any type at all; anything else
    // keeps the proxy URL.
    if (!AREA_POLICIES["whatsapp-media"].contentTypes.includes(uploadType)) {
      console.warn(
        `[mirror-media] not mirroring ${mediaId}: ${uploadType} is not an allowed media type`,
      );
      return null;
    }

    const displayName = mirrorFileName({
      mediaId,
      mimeType: uploadType,
      fileName,
      messageTimestamp,
    });

    // The key is derived from the media id, so a Meta redelivery
    // rewrites byte-identical content at the same key instead of
    // orphaning a duplicate.
    return await store({
      accountId,
      mediaId,
      body: new Uint8Array(buffer),
      contentType: uploadType,
      ext: extensionForMime(uploadType),
      displayName,
    });
  } catch (error) {
    console.warn(
      `[mirror-media] could not mirror ${mediaId}:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}
