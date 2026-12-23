import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  StorageKeyError,
  createDownloadUrl,
  deleteObject,
  parseObjectKey,
} from '@/server/platform/storage';

/** Activity log archives: only the owner reads them, nobody deletes them. */
function isAuditArchive(key: string): boolean {
  return parseObjectKey(key)?.area === 'audit-archive';
}

/**
 * Stable app URL for an object in the private media bucket
 * (`@/lib/storage/object-url`):
 *
 *   GET    /api/storage/files/<accountId>/<area>/<uuid>.<ext>[?name=…]
 *          → 302 to a short-lived presigned S3 GET
 *   DELETE /api/storage/files/<key>
 *          → removes a staged upload (cancelled draft, failed send)
 *
 * The session decides the account; a key under any other account is a
 * 404, the same as a key that doesn't exist, so the route can't be used
 * to probe other tenants.
 */

/** Lifetime of the presigned URL the redirect points at. */
const DOWNLOAD_SECONDS = 10 * 60;
/**
 * How long the browser may reuse the redirect itself. Shorter than the
 * URL's lifetime, so a cached redirect never points at an expired URL;
 * long enough that a thread's thumbnails aren't re-signed on every
 * render, which also lets the browser cache the S3 response by its URL.
 */
const REDIRECT_CACHE_SECONDS = DOWNLOAD_SECONDS - 120;

type Ctx = { params: Promise<{ key: string[] }> };

async function keyOf(ctx: Ctx): Promise<string> {
  const { key } = await ctx.params;
  return key.join('/');
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function GET(request: Request, ctx: Ctx) {
  try {
    const { accountId, role } = await getCurrentAccount();
    const key = await keyOf(ctx);
    if (isAuditArchive(key) && role !== 'owner') return notFound();
    const url = new URL(request.url);
    const name = url.searchParams.get('name') || undefined;
    const download = url.searchParams.get('download') === '1';

    const target = await createDownloadUrl({
      accountId,
      key,
      expiresIn: DOWNLOAD_SECONDS,
      filename: name,
      disposition: download ? 'attachment' : 'inline',
    });
    return new NextResponse(null, {
      status: 302,
      headers: {
        Location: target,
        'Cache-Control': `private, max-age=${REDIRECT_CACHE_SECONDS}`,
        // The presigned URL is a bearer token; keep it out of Referer
        // headers sent onward from S3-served documents.
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch (err) {
    if (err instanceof StorageKeyError) return notFound();
    return toErrorResponse(err);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const { accountId } = await getCurrentAccount();
    const key = await keyOf(ctx);
    if (isAuditArchive(key)) return notFound();
    await deleteObject({ accountId, key });
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof StorageKeyError) return notFound();
    return toErrorResponse(err);
  }
}
