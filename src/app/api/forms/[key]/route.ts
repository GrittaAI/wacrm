import { NextResponse } from 'next/server';

import { createSystemDataClient } from '@/lib/data/server';
import { checkClientRateLimit, checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { submitWebsiteForm } from '@/lib/lead-source/website-form-service';

type Params = { params: Promise<{ key: string }> };

/** Larger posts are refused (a form is a few hundred bytes). */
const MAX_BODY_BYTES = 16_000;

/** The page a form sent without JavaScript shows for a 429 (the snippet has its own words). */
const ALREADY_PAGE = "We've already got your messages. Please message us on WhatsApp or try again later.";
const BUSY_PAGE = "We can't take more messages right now. Please message us on WhatsApp or try again later.";

/**
 * POST /api/forms/[key] — the website form snippet (Settings › Deals
 * & currency) posts here. Public: the form key is not a secret, it only
 * says which account the lead is for. Guarded by (DECISIONS.md
 * 2026-12-25, rounds 2 and 3): a per-visitor rate limit across every
 * form (keyed on the visitor's address as the hosting writes it; one
 * shared bucket, ten times larger, when there is none), the account's list of allowed sites
 * (none: the form is off; www or not is one site), then a budget per
 * real form, a hidden honeypot field, a 16 KB body read as it streams,
 * a duplicate guard and, in the database, a cap per account per hour
 * and three posts per known person per hour.
 *
 * Takes form-encoded or multipart (the snippet, and a plain HTML form
 * without JavaScript) or JSON.
 */
export async function POST(request: Request, { params }: Params) {
  const { key } = await params;
  const origin = request.headers.get('origin');
  const cors = corsHeaders(origin);

  // With no per-visitor address (getClientIp) such posts share one
  // bucket with ten times the limit; the per-form budget and the
  // database's caps hold as well.
  const perIp = checkClientRateLimit('website-form-ip', request, RATE_LIMITS.websiteForm);
  if (!perIp.success) {
    if (request.headers.get('sec-fetch-mode') === 'navigate') return page(BUSY_PAGE, 429);
    return withHeaders(rateLimitResponse(perIp), cors);
  }

  const fields = await readFields(request);
  if (fields === 'too_large') return NextResponse.json({ error: 'Too large' }, { status: 413, headers: cors });
  if (!fields) return NextResponse.json({ error: 'Unreadable form' }, { status: 400, headers: cors });

  const navigate = request.headers.get('sec-fetch-mode') === 'navigate';
  try {
    const system = createSystemDataClient();
    const asForm = createSystemDataClient({ actor: { kind: 'website_form', label: 'Website form' } });
    const result = await submitWebsiteForm(
      { system, asForm },
      {
        formKey: key,
        origin,
        fields,
        limitForm: (formKey) => {
          const r = checkRateLimit(`website-form-key:${formKey}`, RATE_LIMITS.websiteFormKey);
          return r.success ? { ok: true } : { ok: false, retryAfterMs: Math.max(0, r.reset - Date.now()) };
        },
      },
    );
    switch (result.status) {
      case 'not_found':
        return NextResponse.json({ error: 'Unknown form' }, { status: 404, headers: cors });
      case 'origin_refused':
        // No CORS header: the page's script can't read the answer either.
        return NextResponse.json(
          { error: result.reason === 'no_sites' ? 'This form has no websites added yet' : 'This site may not use this form' },
          { status: 403 },
        );
      case 'rate_limited': {
        const retry = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
        return navigate
          ? page(BUSY_PAGE, 429)
          : NextResponse.json({ error: 'Too many messages right now, please try later', reason: 'busy' }, { status: 429, headers: { ...cors, 'Retry-After': String(retry) } });
      }
      case 'busy':
        // 'person': this number's three posts this hour are in already
        // (the snippet says so, and never calls them a new lead);
        // 'account': the account's hourly cap is used.
        if (result.reason === 'person') {
          return navigate
            ? page(ALREADY_PAGE, 429)
            : NextResponse.json({ error: 'Your messages are in already, please try later', reason: 'person' }, { status: 429, headers: { ...cors, 'Retry-After': '3600' } });
        }
        return navigate
          ? page(BUSY_PAGE, 429)
          : NextResponse.json({ error: 'Too many messages right now, please try later', reason: 'busy' }, { status: 429, headers: { ...cors, 'Retry-After': '600' } });
      case 'invalid':
        return navigate
          ? page(result.errors.includes('phone') ? 'Please go back and check your WhatsApp number.' : 'Please go back and check your email address.', 400)
          : NextResponse.json({ error: 'Please check the form', fields: result.errors }, { status: 400, headers: cors });
      case 'spam':
      case 'duplicate':
        return navigate ? page('Thanks!', 200) : NextResponse.json({ ok: true }, { headers: cors });
      case 'ok':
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

/**
 * The body, read as it streams and stopped past MAX_BODY_BYTES whatever
 * Content-Length says (a chunked post has none), then parsed.
 */
async function readFields(request: Request): Promise<Record<string, unknown> | null | 'too_large'> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return 'too_large';
  const bytes = await readCapped(request, MAX_BODY_BYTES);
  if (bytes === 'too_large') return 'too_large';
  if (!bytes) return null;
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) {
      const body = JSON.parse(new TextDecoder().decode(bytes));
      return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    }
    // Re-wrap the bytes already read so the platform parses url-encoded
    // and multipart the same way as before.
    const form = await new Response(bytes, { headers: { 'content-type': type } }).formData();
    const out: Record<string, unknown> = {};
    form.forEach((value, name) => {
      if (typeof value === 'string') out[name] = value;
    });
    return out;
  } catch {
    return null;
  }
}

async function readCapped(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null | 'too_large'> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return 'too_large';
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** A plain page for a form sent without JavaScript. */
function page(message: string, status: number): NextResponse {
  const safe = message.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe}</title><p style="font:16px system-ui;margin:3rem auto;max-width:28rem;text-align:center">${safe}</p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}
