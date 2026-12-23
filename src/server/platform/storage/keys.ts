import { createHash, randomUUID } from 'node:crypto';

/**
 * Object keys and the rules each storage area enforces.
 *
 * Every object lives at
 *
 *   <accountId>/<area>/<uuid>[.<ext>]
 *
 * The account id comes first so one prefix holds everything a coach
 * owns (IAM conditions, lifecycle rules and an account export can all
 * work per prefix), and nothing else may sit in the bucket. Keys are
 * minted here, never taken from a client as-is: anything that arrives
 * from outside goes through `assertAccountKey()` against the account
 * the server resolved for the caller.
 */

export const STORAGE_AREAS = [
  'avatars',
  'whatsapp-media',
  'progress-photos',
  // Activity log entries older than 12 months, written only by the
  // archive job. No browser uploads (empty policy below); the files
  // route lets only the owner read them and nobody delete them.
  'audit-archive',
] as const;

export type StorageArea = (typeof STORAGE_AREAS)[number];

export interface AreaPolicy {
  /** Largest object a presigned upload may carry. */
  maxBytes: number;
  /** Content types a presigned upload may declare (lower case, no parameters). */
  contentTypes: readonly string[];
}

const IMAGES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * Limits for browser uploads. They mirror the Supabase buckets they
 * replace (migrations 008 avatars, 023/039 chat-media, 016 flow-media),
 * so nothing that used to upload is refused and nothing new gets in.
 * Server-side writes (`putObject`) aren't checked against these: the
 * server already decided what it is storing.
 */
export const AREA_POLICIES: Record<StorageArea, AreaPolicy> = {
  avatars: {
    maxBytes: 2 * 1024 * 1024,
    contentTypes: [...IMAGES, 'image/gif'],
  },
  'whatsapp-media': {
    maxBytes: 16 * 1024 * 1024,
    contentTypes: [
      ...IMAGES,
      'image/gif',
      'video/mp4',
      'video/3gpp',
      'video/3gp',
      'video/quicktime',
      'application/pdf',
      'application/vnd.ms-powerpoint',
      'application/msword',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'audio/ogg',
      'audio/opus',
      'audio/mpeg',
      'audio/aac',
      'audio/mp4',
      'audio/amr',
    ],
  },
  'progress-photos': {
    maxBytes: 10 * 1024 * 1024,
    contentTypes: [...IMAGES, 'image/heic', 'image/heif'],
  },
  'audit-archive': { maxBytes: 0, contentTypes: [] },
};

/** A key, an area or a content type the caller may not use. */
export class StorageKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageKeyError';
  }
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID}$`);
const EXT_RE = /^[a-z0-9]{1,10}$/;
const KEY_RE = new RegExp(
  `^(${UUID})/(${STORAGE_AREAS.join('|')})/(${UUID})(?:\\.([a-z0-9]{1,10}))?$`
);

export interface ObjectKeyParts {
  accountId: string;
  area: StorageArea;
  id: string;
  ext?: string;
}

export function isStorageArea(value: unknown): value is StorageArea {
  return STORAGE_AREAS.includes(value as StorageArea);
}

function assertUuid(value: string, what: string): string {
  if (!UUID_RE.test(value)) throw new StorageKeyError(`${what} must be a UUID`);
  return value;
}

/** Normalise `.JPG` / `jpg` to `jpg`; reject anything that isn't a short alnum run. */
function normaliseExt(ext: string | undefined): string | undefined {
  if (ext === undefined || ext === '') return undefined;
  const clean = ext.replace(/^\./, '').toLowerCase();
  if (!EXT_RE.test(clean)) throw new StorageKeyError('Invalid file extension');
  return clean;
}

/**
 * Mint a key for a new object. `id` defaults to a random UUID; pass one
 * (e.g. from `stableObjectId`) when the same input must always land on
 * the same key.
 */
export function newObjectKey(
  accountId: string,
  area: StorageArea,
  opts: { ext?: string; id?: string } = {}
): string {
  assertUuid(accountId, 'accountId');
  if (!isStorageArea(area)) throw new StorageKeyError('Unknown storage area');
  const id = assertUuid(opts.id ?? randomUUID(), 'id');
  const ext = normaliseExt(opts.ext);
  return `${accountId}/${area}/${id}${ext ? `.${ext}` : ''}`;
}

/**
 * Deterministic UUID (RFC 9562 version 8, SHA-256 based) for a tuple of
 * strings. Lets a retried job, such as a redelivered webhook, write the
 * same object instead of leaving a second copy behind.
 */
export function stableObjectId(...parts: string[]): string {
  const hex = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Split a key into its parts, or `null` if it isn't one of ours. */
export function parseObjectKey(key: string): ObjectKeyParts | null {
  const m = KEY_RE.exec(key);
  if (!m) return null;
  return {
    accountId: m[1],
    area: m[2] as StorageArea,
    id: m[3],
    ...(m[4] ? { ext: m[4] } : {}),
  };
}

/**
 * The only gate between a key that came from outside (a URL, a request
 * body, a database row) and the bucket: it must be well formed, belong
 * to `accountId`, and, when `area` is given, sit in that area.
 */
export function assertAccountKey(
  accountId: string,
  key: string,
  area?: StorageArea
): ObjectKeyParts {
  const parts = parseObjectKey(key);
  if (!parts) throw new StorageKeyError('Not a storage key');
  if (parts.accountId !== accountId) {
    throw new StorageKeyError('Key belongs to another account');
  }
  if (area && parts.area !== area) {
    throw new StorageKeyError(`Key is not in the ${area} area`);
  }
  return parts;
}

/** `image/JPEG; charset=x` → `image/jpeg`. */
export function normaliseContentType(value: string): string {
  return value.split(';')[0].trim().toLowerCase();
}
