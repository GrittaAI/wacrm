import { NextResponse } from 'next/server';

import { createSystemDataClient } from '@/lib/data/server';
import { loadCheckin } from '@/lib/coaching/public-checkin';
import { limitPublicCheckin, linkGone } from '@/lib/coaching/public-route';
import { StorageKeyError, createUploadUrl } from '@/server/platform/storage';

type Params = { params: Promise<{ token: string }> };

/**
 * POST /api/checkin/[token]/upload  { contentType, size }
 *
 * A presigned PUT for one progress photo, in the coach's account. The
 * key is chosen here; content type and size are signed into the URL.
 */
export async function POST(request: Request, { params }: Params) {
  const limited = limitPublicCheckin(request);
  if (limited) return limited;
  const { token } = await params;
  try {
    const view = await loadCheckin(createSystemDataClient(), token);
    if (!view) return linkGone();
    const body = (await request.json().catch(() => null)) as { contentType?: unknown; size?: unknown } | null;
    if (!body || typeof body.contentType !== 'string' || typeof body.size !== 'number') {
      return NextResponse.json({ error: 'Invalid upload request' }, { status: 400 });
    }
    const upload = await createUploadUrl({
      accountId: view.accountId,
      area: 'progress-photos',
      contentType: body.contentType,
      size: body.size,
    });
    return NextResponse.json({
      key: upload.key,
      url: upload.url,
      method: upload.method,
      headers: upload.headers,
    });
  } catch (err) {
    if (err instanceof StorageKeyError) {
      return NextResponse.json({ error: err.message, code: 'file' }, { status: 400 });
    }
    console.error('[checkin] upload url failed:', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
