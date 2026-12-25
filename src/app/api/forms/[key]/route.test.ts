import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as { fields: Record<string, unknown>; origin: string | null }[],
  result: { status: 'ok', contactId: 'c1', dealId: 'd1', created: true } as Record<string, unknown>,
}));

vi.mock('@/lib/data/server', () => ({
  createSystemDataClient: () => ({}),
}));

vi.mock('@/lib/lead-source/website-form-service', () => ({
  submitWebsiteForm: vi.fn(async (_clients: unknown, input: { fields: Record<string, unknown>; origin: string | null }) => {
    h.calls.push({ fields: input.fields, origin: input.origin });
    return h.result;
  }),
}));

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { POST } from './route';

const KEY = `wf_${'a'.repeat(32)}`;
const params = { params: Promise.resolve({ key: KEY }) };
let ip = 0;

/** A body sent as a stream (chunked: no Content-Length). */
function chunked(text: string, size = 4096): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

function post(body: BodyInit | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) {
  return new Request(`http://localhost/api/forms/${KEY}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'https://coach.com',
      'x-forwarded-for': `198.51.100.${(ip += 1)}`,
      ...headers,
    },
    body: body as BodyInit,
    duplex: 'half',
  } as RequestInit);
}

beforeEach(() => {
  h.calls = [];
  h.result = { status: 'ok', contactId: 'c1', dealId: 'd1', created: true };
  __resetRateLimitForTests();
});

describe('POST /api/forms/[key]', () => {
  it('reads a small form and passes its fields on', async () => {
    const res = await POST(post('name=Asha&phone=%2B919800000001'), params);
    expect(res.status).toBe(200);
    expect(h.calls).toEqual([{ fields: { name: 'Asha', phone: '+919800000001' }, origin: 'https://coach.com' }]);
  });

  it('refuses a body declared over 16 KB without reading it', async () => {
    const res = await POST(post('phone=1', { 'content-length': '20000' }), params);
    expect(res.status).toBe(413);
    expect(h.calls).toEqual([]);
  });

  it('refuses a chunked body (no Content-Length) once it passes 16 KB as it streams', async () => {
    const res = await POST(post(chunked(`phone=%2B919800000001&message=${'y'.repeat(200_000)}`)), params);
    expect(res.status).toBe(413);
    expect(h.calls).toEqual([]);
  });

  it('takes a small chunked body', async () => {
    const res = await POST(post(chunked('phone=%2B919800000001&name=Chunk', 5)), params);
    expect(res.status).toBe(200);
    expect(h.calls[0].fields).toEqual({ phone: '+919800000001', name: 'Chunk' });
  });

  it('takes JSON up to the cap', async () => {
    const res = await POST(post(JSON.stringify({ phone: '+919800000001', utm_source: 'news' }), { 'content-type': 'application/json' }), params);
    expect(res.status).toBe(200);
    expect(h.calls[0].fields).toEqual({ phone: '+919800000001', utm_source: 'news' });
  });

  it('a form with no websites listed answers 403 with no CORS header', async () => {
    h.result = { status: 'origin_refused', reason: 'no_sites' };
    const res = await POST(post('phone=%2B919800000001'), params);
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(await res.json()).toEqual({ error: 'This form has no websites added yet' });
  });

  it('limits one visitor to 10 posts a minute, whatever X-Real-IP says', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await POST(post('phone=%2B919800000001', { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': `10.0.0.${i}` }), params);
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
