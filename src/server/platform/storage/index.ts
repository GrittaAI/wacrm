import 'server-only';

/**
 * Storage module: the only way server code reaches the media bucket.
 *
 *   createUploadUrl / createDownloadUrl   presigned PUT / GET for browsers
 *   putObject / getObject / headObject /
 *   deleteObject / copyObject             server-side object work
 *
 * Keys are always `<accountId>/<area>/<uuid>[.<ext>]`. Every call takes
 * the caller's account id and refuses keys outside it, so a key that
 * came from a URL or request body is safe to pass straight in.
 *
 * Feature code imports from "@/server/platform/storage", never from the AWS SDK.
 */
export {
  copyObject,
  createDownloadUrl,
  createUploadUrl,
  deleteObject,
  getObject,
  headObject,
  putObject,
} from './s3';
export type {
  CreateDownloadUrlInput,
  CreateUploadUrlInput,
  PutObjectInput,
  StoredObject,
  UploadUrl,
} from './s3';
export {
  AREA_POLICIES,
  STORAGE_AREAS,
  StorageKeyError,
  assertAccountKey,
  isStorageArea,
  newObjectKey,
  parseObjectKey,
  stableObjectId,
} from './keys';
export type { AreaPolicy, ObjectKeyParts, StorageArea } from './keys';
export { readLeadSheetIndex, writeLeadSheetIndex } from './lead-sheet-index';
export type { LeadSheetIndex, LeadSheetIndexEntry } from './lead-sheet-index';
