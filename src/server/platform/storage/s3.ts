import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  AREA_POLICIES,
  StorageKeyError,
  assertAccountKey,
  newObjectKey,
  normaliseContentType,
  type StorageArea,
} from './keys';

/**
 * Server-side access to the private media bucket.
 *
 * The bucket blocks public access; browsers only ever see presigned
 * URLs. Every function takes the account id the server resolved for the
 * caller and checks the key against it (see `assertAccountKey`), so a
 * key copied from another coach's URL can't be read, written, copied or
 * deleted through this module.
 */

interface StorageConfig {
  bucket: string;
  region?: string;
}

function readConfig(): StorageConfig {
  const bucket = process.env.MEDIA_BUCKET;
  if (!bucket) {
    throw new Error('MEDIA_BUCKET must be set to reach object storage.');
  }
  return { bucket, region: process.env.AWS_REGION };
}

/**
 * The S3 client this module uses. Checksums are only added when an
 * operation requires them: by default the SDK puts a CRC32 of the
 * (empty) request body into presigned PUT URLs, and S3 then rejects the
 * browser's real upload as a checksum mismatch.
 */
export function newS3Client(config: S3ClientConfig = {}): S3Client {
  return new S3Client({
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    ...config,
  });
}

let cached: { client: S3Client; config: StorageConfig } | undefined;

function getStorage() {
  if (!cached) {
    const config = readConfig();
    cached = { client: newS3Client({ region: config.region }), config };
  }
  return cached;
}

/** The bucket for the app's own files, outside every account (lead-sheet-index.ts). */
export function storageForSystem(): { client: S3Client; bucket: string } {
  const { client, config } = getStorage();
  return { client, bucket: config.bucket };
}

/** For tests: drop the cached client so a new config/mocked client is picked up. */
export function resetStorageForTests(client?: S3Client) {
  cached = client ? { client, config: readConfig() } : undefined;
}

/** Upload URLs live long enough for a slow 16 MB upload on mobile data. */
const UPLOAD_EXPIRY_SECONDS = 10 * 60;
/** Default lifetime of a download URL. Short: they are minted per view. */
const DOWNLOAD_EXPIRY_SECONDS = 5 * 60;
/** SigV4 refuses anything past 7 days; keep well under it. */
const MAX_EXPIRY_SECONDS = 24 * 60 * 60;

function clampExpiry(seconds: number | undefined, fallback: number): number {
  const s = Math.floor(seconds ?? fallback);
  if (!(s > 0)) return fallback;
  return Math.min(s, MAX_EXPIRY_SECONDS);
}

// ------------------------------------------------------------
// Presigned URLs
// ------------------------------------------------------------

export interface CreateUploadUrlInput {
  accountId: string;
  area: StorageArea;
  /** What the browser will send as `Content-Type`; must be allowed in the area. */
  contentType: string;
  /** Exact byte size of the file. Signed into the URL, so S3 refuses any other length. */
  size: number;
  /** Tighter ceiling than the area's own, e.g. Meta's 5 MB image cap. */
  maxBytes?: number;
  /** File extension for the key (`jpg`, `pdf`…). */
  ext?: string;
  expiresIn?: number;
  cacheControl?: string;
}

export interface UploadUrl {
  key: string;
  url: string;
  method: 'PUT';
  /** Headers the PUT must carry exactly; they are part of the signature. */
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Presigned PUT for one new object. Content type and length are signed
 * headers: S3 rejects the upload (403 SignatureDoesNotMatch) if the
 * browser sends a different type or a different number of bytes, so the
 * checks made here hold for what actually lands in the bucket.
 */
export async function createUploadUrl(
  input: CreateUploadUrlInput
): Promise<UploadUrl> {
  const policy = AREA_POLICIES[input.area];
  if (!policy) throw new StorageKeyError('Unknown storage area');

  const contentType = normaliseContentType(input.contentType);
  if (!policy.contentTypes.includes(contentType)) {
    throw new StorageKeyError(
      `Content type ${contentType || '(none)'} is not allowed in ${input.area}`
    );
  }

  const limit = Math.min(policy.maxBytes, input.maxBytes ?? Infinity);
  if (!Number.isInteger(input.size) || input.size <= 0) {
    throw new StorageKeyError('File size must be a positive whole number');
  }
  if (input.size > limit) {
    throw new StorageKeyError(
      `File is ${input.size} bytes; the limit is ${limit}`
    );
  }

  const key = newObjectKey(input.accountId, input.area, { ext: input.ext });
  const cacheControl = input.cacheControl ?? 'private, max-age=31536000';
  const expiresIn = clampExpiry(input.expiresIn, UPLOAD_EXPIRY_SECONDS);
  const { client, config } = getStorage();

  const url = await getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: input.size,
      CacheControl: cacheControl,
    }),
    {
      expiresIn,
      signableHeaders: new Set([
        'content-type',
        'content-length',
        'cache-control',
      ]),
    }
  );

  return {
    key,
    url,
    method: 'PUT',
    headers: { 'Content-Type': contentType, 'Cache-Control': cacheControl },
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  };
}

export interface CreateDownloadUrlInput {
  accountId: string;
  key: string;
  /** Seconds; default 5 minutes, at most 24 hours. */
  expiresIn?: number;
  /** Name the browser should save or show the file under. */
  filename?: string;
  /** `attachment` makes the browser download instead of display. */
  disposition?: 'inline' | 'attachment';
}

/** RFC 6266 header with an ASCII fallback and the UTF-8 name. */
export function contentDisposition(
  disposition: 'inline' | 'attachment',
  filename?: string
): string {
  if (!filename) return disposition;
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const utf8 = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** Short-lived presigned GET for an object of `accountId`. */
export async function createDownloadUrl(
  input: CreateDownloadUrlInput
): Promise<string> {
  assertAccountKey(input.accountId, input.key);
  const { client, config } = getStorage();
  const wantsDisposition = input.filename || input.disposition;
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: input.key,
      ...(wantsDisposition
        ? {
            ResponseContentDisposition: contentDisposition(
              input.disposition ?? 'inline',
              input.filename
            ),
          }
        : {}),
    }),
    { expiresIn: clampExpiry(input.expiresIn, DOWNLOAD_EXPIRY_SECONDS) }
  );
}

// ------------------------------------------------------------
// Server-side object operations
// ------------------------------------------------------------

export interface PutObjectInput {
  accountId: string;
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl?: string;
}

export async function putObject(input: PutObjectInput): Promise<void> {
  assertAccountKey(input.accountId, input.key);
  const { client, config } = getStorage();
  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: input.key,
      Body: input.body,
      ContentType: normaliseContentType(input.contentType),
      CacheControl: input.cacheControl ?? 'private, max-age=31536000',
    })
  );
}

export interface StoredObject {
  body: Uint8Array;
  contentType?: string;
  size: number;
}

export function isNotFound(err: unknown): boolean {
  return (
    err instanceof S3ServiceException &&
    (err.name === 'NoSuchKey' ||
      err.name === 'NotFound' ||
      err.$metadata?.httpStatusCode === 404)
  );
}

/** Read a whole object into memory, or `null` if it doesn't exist. */
export async function getObject(input: {
  accountId: string;
  key: string;
}): Promise<StoredObject | null> {
  assertAccountKey(input.accountId, input.key);
  const { client, config } = getStorage();
  try {
    const res = await client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: input.key })
    );
    const body = res.Body
      ? await res.Body.transformToByteArray()
      : new Uint8Array();
    return {
      body,
      contentType: res.ContentType,
      size: res.ContentLength ?? body.byteLength,
    };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/** Size and type of an object without its bytes, or `null` if it doesn't exist. */
export async function headObject(input: {
  accountId: string;
  key: string;
}): Promise<{ contentType?: string; size: number } | null> {
  assertAccountKey(input.accountId, input.key);
  const { client, config } = getStorage();
  try {
    const res = await client.send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: input.key })
    );
    return { contentType: res.ContentType, size: res.ContentLength ?? 0 };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

/** Delete an object. Deleting one that doesn't exist is not an error (S3 semantics). */
export async function deleteObject(input: {
  accountId: string;
  key: string;
}): Promise<void> {
  assertAccountKey(input.accountId, input.key);
  const { client, config } = getStorage();
  await client.send(
    new DeleteObjectCommand({ Bucket: config.bucket, Key: input.key })
  );
}

/**
 * Copy an object to a new key in the same account (optionally another
 * area) and return the new key. Copies never cross accounts.
 */
export async function copyObject(input: {
  accountId: string;
  fromKey: string;
  toArea?: StorageArea;
}): Promise<string> {
  const from = assertAccountKey(input.accountId, input.fromKey);
  const toKey = newObjectKey(input.accountId, input.toArea ?? from.area, {
    ext: from.ext,
  });
  const { client, config } = getStorage();
  await client.send(
    new CopyObjectCommand({
      Bucket: config.bucket,
      Key: toKey,
      CopySource: `${config.bucket}/${input.fromKey}`,
    })
  );
  return toKey;
}
