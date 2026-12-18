import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  account: {
    accountId: '11111111-1111-4111-8111-111111111111',
    userId: 'u1',
  } as { accountId: string; userId: string } | null,
  deleteObject: vi.fn(async () => {}),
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

vi.mock('@/server/platform/storage', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('@/server/platform/storage')>();
  return { ...real, deleteObject: h.deleteObject };
});

import { DELETE, GET } from './route';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';

function ctx(key: string) {
  return { params: Promise.resolve({ key: key.split('/') }) };
}

beforeEach(() => {
  h.account = { accountId: ACCOUNT, userId: 'u1' };
});

describe('GET /api/storage/files/[...key]', () => {
  it('redirects to a short-lived signed URL for the caller’s object', async () => {
    const key = `${ACCOUNT}/avatars/${ID}.png`;
    const res = await GET(
      new Request(`https://crm.test/api/storage/files/${key}?name=me.png`),
      ctx(key)
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe(`/${key}`);
    expect(location.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(location.searchParams.get('response-content-disposition')).toContain(
      'me.png'
    );
    expect(res.headers.get('cache-control')).toBe('private, max-age=480');
  });

  it('404s another account’s key and junk alike', async () => {
    for (const key of [
      `${OTHER}/avatars/${ID}.png`,
      'not/a/key',
      `${ACCOUNT}/x/${ID}`,
    ]) {
      const res = await GET(
        new Request(`https://crm.test/api/storage/files/${key}`),
        ctx(key)
      );
      expect(res.status).toBe(404);
    }
  });

  it('401s without a session', async () => {
    h.account = null;
    const key = `${ACCOUNT}/avatars/${ID}.png`;
    const res = await GET(
      new Request(`https://crm.test/api/storage/files/${key}`),
      ctx(key)
    );
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/storage/files/[...key]', () => {
  it('deletes the caller’s object', async () => {
    const key = `${ACCOUNT}/whatsapp-media/${ID}.pdf`;
    const res = await DELETE(new Request('https://crm.test'), ctx(key));
    expect(res.status).toBe(204);
    expect(h.deleteObject).toHaveBeenCalledWith({ accountId: ACCOUNT, key });
  });

  it('refuses another account’s object', async () => {
    h.deleteObject.mockImplementationOnce(async () => {
      const { StorageKeyError } = await import('@/server/platform/storage');
      throw new StorageKeyError('Key belongs to another account');
    });
    const key = `${OTHER}/whatsapp-media/${ID}.pdf`;
    const res = await DELETE(new Request('https://crm.test'), ctx(key));
    expect(res.status).toBe(404);
  });
});
