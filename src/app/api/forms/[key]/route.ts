import { NextResponse, after } from 'next/server';

import { createSystemDataClient } from '@/lib/data/server';
import { flushNotifications } from '@/lib/notifications/team';
import { checkRateLimit, getClientIp, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { submitWebsiteForm } from '@/lib/lead-source/website-form-service';

type Params = { params: Promise<{ key: string }> };

/** Larger posts are refused before they are read (a form is a few hundred bytes). */
const MAX_BODY_BYTES = 16_000;

/**
 * POST /api/forms/[key] — the website form snippet (Settings › Deals
 * & currency) posts here. Public: the form key is not a secret, it only
 * says which account the lead is for. Guarded by an optional list of
 * allowed sites, per-IP and per-form rate limits, a hidden honeypot
 * field and size limits (DECISIONS.md 2026-12-25).
 *
 * Takes form-encoded or multipart (the snippet, and a plain HTML form
 * without JavaScript) or JSON.
 */
export async function POST(request: Request, { params }: Params) {
  const { key } = await params;
  const origin = request.headers.get('origin');
  const cors = corsHeaders(origin);

  const perIp = checkRateLimit(`website-form:${key}:${getClientIp(request)}`, RATE_LIMITS.websiteForm);
  if (!perIp.success) return withHeaders(rateLimitResponse(perIp), cors);
  const perKey = checkRateLimit(`website-form-key:${key}`, RATE_LIMITS.websiteFormKey);
  if (!perKey.success) return withHeaders(rateLimitResponse(perKey), cors);

  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Too large' }, { status: 413, headers: cors });
  }

  const fields = await readFields(request);
  if (!fields) return NextResponse.json({ error: 'Unreadable form' }, { status: 400, headers: cors });

  const navigate = request.headers.get('sec-fetch-mode') === 'navigate';
  try {
    const system = createSystemDataClient();
    const result = await submitWebsiteForm(system, { formKey: key, origin, fields });
    switch (result.status) {
      case 'not_found':
        return NextResponse.json({ error: 'Unknown form' }, { status: 404, headers: cors });
      case 'origin_refused':
        // No CORS header: the page's script can't read the answer either.
        return NextResponse.json({ error: 'This site may not use this form' }, { status: 403 });
      case 'invalid':
        return navigate
          ? page('Please go back and check your WhatsApp number.', 400)
          : NextResponse.json({ error: 'Please check the form', fields: result.errors }, { status: 400, headers: cors });
      case 'spam':
        return navigate ? page('Thanks!', 200) : NextResponse.json({ ok: true }, { headers: cors });
      case 'ok':
        // A new card tells the owners and admins (migration 072's
        // triggers); deliver it once the answer is out.
        after(() => flushNotifications(system).then(() => undefined));
        return navigate ? page('Thanks! We will message you on WhatsApp soon.', 200) : NextResponse.json({ ok: true }, { headers: cors });
    }
  } catch (err) {
    console.error('[forms] submit failed:', err);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500, headers: cors });
  }
}

/** The browser asks first only for JSON posts; the snippet's form posts skip this. */
export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...corsHeaders(request.headers.get('origin')),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  });
}

function corsHeaders(origin: string | null): Record<string, string> {
  // Echo the caller's origin; the allow-list itself is checked against
  // the form's account in submitWebsiteForm (a refused site gets none).
  return {
    'Access-Control-Allow-Origin': origin || '*',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
}

function withHeaders(res: NextResponse, headers: Record<string, string>): NextResponse {
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

async function readFields(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) {
      const body = await request.json();
      return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    }
    const form = await request.formData();
    const out: Record<string, unknown> = {};
    form.forEach((value, name) => {
      if (typeof value === 'string') out[name] = value;
    });
    return out;
  } catch {
    return null;
  }
}

/** A plain page for a form sent without JavaScript. */
function page(message: string, status: number): NextResponse {
  const safe = message.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe}</title><p style="font:16px system-ui;margin:3rem auto;max-width:28rem;text-align:center">${safe}</p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}
