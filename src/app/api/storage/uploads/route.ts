import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  StorageKeyError,
  createUploadUrl,
  isStorageArea,
} from '@/server/platform/storage';

/**
 * POST /api/storage/uploads   { area, contentType, size, ext? }
 *
 * Returns a presigned PUT for a fresh `<accountId>/<area>/<uuid>.<ext>`
 * key in the caller's account. The client never picks the key; the
 * content type and exact size are signed into the URL, so S3 refuses an
 * upload that differs from what was checked here.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount();

    const limit = checkRateLimit(
      `storage-upload:${userId}`,
      RATE_LIMITS.storageUpload
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as {
      area?: unknown;
      contentType?: unknown;
      size?: unknown;
      ext?: unknown;
    } | null;
    if (
      !body ||
      !isStorageArea(body.area) ||
      typeof body.contentType !== 'string' ||
      typeof body.size !== 'number' ||
      (body.ext !== undefined && typeof body.ext !== 'string')
    ) {
      return NextResponse.json(
        { error: 'Invalid upload request' },
        { status: 400 }
      );
    }

    const upload = await createUploadUrl({
      accountId,
      area: body.area,
      contentType: body.contentType,
      size: body.size,
      ext: body.ext,
    });
    return NextResponse.json({
      key: upload.key,
      url: upload.url,
      method: upload.method,
      headers: upload.headers,
      expiresAt: upload.expiresAt.toISOString(),
    });
  } catch (err) {
    if (err instanceof StorageKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return toErrorResponse(err);
  }
}
