import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  account: {
    accountId: '11111111-1111-4111-8111-111111111111',
    userId: 'u1',
  } as { accountId: string; userId: string } | null,
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => {
    if (!h.account)
      throw Object.assign(new Error('Unauthorized'), { status: 401 });
    return h.account;
  },
  toErrorResponse: (err: { status?: number; message: string }) =>
    Response.json({ error: err.message }, { status: err.status ?? 500 }),
}));

// The real presigner, offline: fake credentials from the environment.
process.env.MEDIA_BUCKET = 'test-media-bucket';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY_ID = 'AKIAEXAMPLEEXAMPLE00';
process.env.AWS_SECRET_ACCESS_KEY = 'fake-secret';

import { POST } from './route';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

function post(body: unknown) {
  return POST(
    new Request('https://crm.test/api/storage/uploads', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  h.account = { accountId: ACCOUNT, userId: `u-${Math.random()}` };
});

describe('POST /api/storage/uploads', () => {
  it('returns a presigned PUT for a fresh key in the caller’s account', async () => {
    const res = await post({
      area: 'whatsapp-media',
      contentType: 'application/pdf',
      size: 1234,
      ext: 'pdf',
      key: 'ignored/attacker/choice',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.key).toMatch(
      new RegExp(`^${ACCOUNT}/whatsapp-media/[0-9a-f-]{36}\\.pdf$`)
    );
    expect(body.method).toBe('PUT');
    expect(body.headers['Content-Type']).toBe('application/pdf');
    const url = new URL(body.url);
    expect(url.pathname).toBe(`/${body.key}`);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain(
      'content-length'
    );
  });

  it.each([
    [{ area: 'secrets', contentType: 'image/png', size: 1 }],
    [{ area: 'avatars', contentType: 'image/png', size: '1' }],
    [{ area: 'avatars', contentType: 'text/html', size: 10 }],
    [{ area: 'avatars', contentType: 'image/png', size: 3 * 1024 * 1024 }],
    [{ area: 'avatars', contentType: 'image/png', size: 10, ext: '../x' }],
  ])('400s %j', async (body) => {
    expect((await post(body)).status).toBe(400);
  });

  it('401s without a session', async () => {
    h.account = null;
    expect(
      (await post({ area: 'avatars', contentType: 'image/png', size: 1 }))
        .status
    ).toBe(401);
  });
});
