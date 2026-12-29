import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

import { isNotFound, storageForSystem } from './s3';

/**
 * The connected lead sheets, copied out of the database into one small
 * private file, so the check that runs every minute can tell whether a
 * sheet changed without waking the database (which sleeps when idle, by
 * rule). The database stays the truth: the file is rewritten from it
 * after every change, and once a day.
 *
 * Its key is outside every account's folder, so no storage URL an
 * account can ask for reaches it (keys.ts refuses it).
 */
const KEY = 'system/lead-sheets.json';

export interface LeadSheetIndexEntry {
  id: string;
  spreadsheet_id: string;
  gid: number;
  access: 'email' | 'link';
  content_hash: string | null;
  error: string | null;
}

export interface LeadSheetIndex {
  built_at: string;
  sheets: LeadSheetIndexEntry[];
}

export async function readLeadSheetIndex(): Promise<LeadSheetIndex | null> {
  const { client, bucket } = storageForSystem();
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: KEY }));
    const parsed = JSON.parse((await res.Body?.transformToString()) ?? 'null') as LeadSheetIndex | null;
    return parsed && Array.isArray(parsed.sheets) ? parsed : null;
  } catch (err) {
    if (isNotFound(err) || err instanceof SyntaxError) return null;
    throw err;
  }
}

export async function writeLeadSheetIndex(sheets: LeadSheetIndexEntry[]): Promise<void> {
  const { client, bucket } = storageForSystem();
  const index: LeadSheetIndex = { built_at: new Date().toISOString(), sheets };
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: KEY,
      Body: JSON.stringify(index),
      ContentType: 'application/json',
      CacheControl: 'no-store',
    }),
  );
}
