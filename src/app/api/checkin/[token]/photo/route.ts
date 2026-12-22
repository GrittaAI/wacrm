import { NextResponse } from 'next/server';

import { createSystemDataClient } from '@/lib/data/server';
import { loadCheckin } from '@/lib/coaching/public-checkin';
import { limitPublicCheckin, linkGone } from '@/lib/coaching/public-route';
import { createDownloadUrl } from '@/server/platform/storage';

type Params = { params: Promise<{ token: string }> };

/**
 * GET /api/checkin/[token]/photo?slot=front
 *
 * The photo the client saved for a slot on this check-in, so the page
 * can show it again when they come back. Only this check-in's own
 * photos: the link opens nothing else in the account.
 */
export async function GET(request: Request, { params }: Params) {
  const limited = limitPublicCheckin(request);
  if (limited) return limited;
  const { token } = await params;
  try {
    const view = await loadCheckin(createSystemDataClient(), token);
    if (!view) return linkGone();
    const slot = new URL(request.url).searchParams.get('slot');
    const photo = view.photos.find((p) => p.slot === slot);
    if (!photo) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const target = await createDownloadUrl({
      accountId: view.accountId,
      key: photo.key,
      expiresIn: 300,
      disposition: 'inline',
    });
    return new NextResponse(null, {
      status: 302,
      headers: { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    });
  } catch (err) {
    console.error('[checkin] photo failed:', err);
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
}
