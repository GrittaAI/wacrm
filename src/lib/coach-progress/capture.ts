import { classifyProgressMedia, type ProgressMatch } from './classify';
import { entryDateFor } from './day';
import type {
  ProgressMediaKind,
  ProgressSettings,
  ProgressSource,
} from './types';

/**
 * Inbound WhatsApp media → progress photo on that day's check-in.
 *
 * The decision (`planProgressCapture`) is pure. Doing it
 * (`captureInboundProgressMedia`) goes through two narrow ports so the
 * database and the file store can change underneath without touching
 * the rules:
 *
 *   ProgressRepository   settings, contact tags, entry + media rows
 *   ProgressMediaStore   "store this media, give me a key"
 */

/** "Store this media, give me a key." */
export interface ProgressMediaStore {
  store(input: {
    accountId: string;
    contactId: string;
    /** Where the bytes are now (the inbound message's media URL). */
    sourceUrl: string;
    mimeType: string | null;
  }): Promise<{ key: string } | null>;
}

/**
 * The existing media path: inbound media is already mirrored into
 * chat-media (or served by the media proxy) by the webhook, so the
 * message's URL is the key. Replaced by the storage module's
 * 'progress-photos' area when S3 lands.
 */
export const messageMediaStore: ProgressMediaStore = {
  async store({ sourceUrl }) {
    return sourceUrl ? { key: sourceUrl } : null;
  },
};

export interface ProgressRepository {
  loadSettings(accountId: string): Promise<ProgressSettings>;
  contactTagNames(accountId: string, contactId: string): Promise<string[]>;
  /** Id of the contact's entry for that day, created if missing. */
  ensureEntry(input: {
    accountId: string;
    contactId: string;
    entryDate: string;
    source: ProgressSource;
  }): Promise<string>;
  /** False when this message's media was already filed (redelivery). */
  addMedia(input: {
    accountId: string;
    entryId: string;
    storageKey: string;
    kind: ProgressMediaKind;
    mimeType: string | null;
    caption: string | null;
    takenAt: string;
    messageId: string | null;
  }): Promise<boolean>;
}

export interface InboundProgressMedia {
  accountId: string;
  contactId: string;
  /** messages.id of the stored inbound message. */
  messageId: string | null;
  /** WhatsApp message type: 'image', 'video', 'sticker', 'text', … */
  messageType: string;
  mediaUrl: string | null;
  mimeType: string | null;
  caption: string | null;
  receivedAt: Date;
}

export type ProgressCapturePlan =
  | { capture: false; match: ProgressMatch }
  | {
      capture: true;
      match: ProgressMatch;
      entryDate: string;
      kind: ProgressMediaKind;
    };

export function planProgressCapture(
  message: InboundProgressMedia,
  settings: ProgressSettings,
  contactTagNames: readonly string[]
): ProgressCapturePlan {
  const match = classifyProgressMedia({
    contentType: message.messageType,
    mediaUrl: message.mediaUrl,
    caption: message.caption,
    contactTagNames,
    settings,
  });
  if (!match.matched) return { capture: false, match };
  return {
    capture: true,
    match,
    entryDate: entryDateFor(message.receivedAt, settings.timezone),
    kind: message.messageType === 'video' ? 'video' : 'image',
  };
}

export type CaptureResult =
  | { status: 'skipped'; reason: string }
  | { status: 'duplicate'; entryId: string }
  | { status: 'captured'; entryId: string; entryDate: string };

/** Only image and video messages can ever become progress media. */
export function mayBeProgressMedia(messageType: string): boolean {
  return messageType === 'image' || messageType === 'video';
}

export async function captureInboundProgressMedia(
  message: InboundProgressMedia,
  deps: { repo: ProgressRepository; mediaStore?: ProgressMediaStore }
): Promise<CaptureResult> {
  // Cheap exit before any query: most inbound messages are text.
  if (!mayBeProgressMedia(message.messageType) || !message.mediaUrl) {
    return { status: 'skipped', reason: 'not_media' };
  }
  const { repo, mediaStore = messageMediaStore } = deps;

  const settings = await repo.loadSettings(message.accountId);
  if (!settings.enabled) return { status: 'skipped', reason: 'disabled' };
  const tags = await repo.contactTagNames(message.accountId, message.contactId);

  const plan = planProgressCapture(message, settings, tags);
  if (!plan.capture) return { status: 'skipped', reason: plan.match.reason };

  const stored = await mediaStore.store({
    accountId: message.accountId,
    contactId: message.contactId,
    sourceUrl: message.mediaUrl,
    mimeType: message.mimeType,
  });
  if (!stored) return { status: 'skipped', reason: 'store_failed' };

  const entryId = await repo.ensureEntry({
    accountId: message.accountId,
    contactId: message.contactId,
    entryDate: plan.entryDate,
    source: 'whatsapp',
  });
  const added = await repo.addMedia({
    accountId: message.accountId,
    entryId,
    storageKey: stored.key,
    kind: plan.kind,
    mimeType: message.mimeType,
    caption: message.caption,
    takenAt: message.receivedAt.toISOString(),
    messageId: message.messageId,
  });
  if (!added) return { status: 'duplicate', entryId };
  return { status: 'captured', entryId, entryDate: plan.entryDate };
}
