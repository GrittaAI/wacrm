import { afterEach, describe, expect, it, vi } from 'vitest';

const requireRole = vi.hoisted(() => vi.fn(async () => { throw new Error('reached'); }));
vi.mock('@/lib/auth/account', async (original) => ({ ...(await original<object>()), requireRole }));

import { POST as connect } from './route';
import { POST as preview } from './preview/route';

const post = () => new Request('http://x/api/lead-sheets', { method: 'POST', body: '{}' });

describe('connecting a sheet is offered on the client site only', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    requireRole.mockClear();
  });

  it.each([['connect', connect], ['preview', preview]])('%s is refused where WhatsApp Web is off', async (_n, route) => {
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', '');
    expect((await route(post())).status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it.each([['connect', connect], ['preview', preview]])('%s goes on where it is on', async (_n, route) => {
    vi.stubEnv('NEXT_PUBLIC_WAHA_ENABLED', 'true');
    await route(post());
    expect(requireRole).toHaveBeenCalled();
  });
});
