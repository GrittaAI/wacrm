import { afterEach, describe, expect, it, vi } from 'vitest';

const check = vi.hoisted(() => vi.fn(async () => ({ sheets: 0, synced: 0, added: 0, failed: 0 })));
vi.mock('@/lib/lead-sheets/service', () => ({ checkLeadSheets: check }));
import { GET } from './route';

afterEach(() => vi.unstubAllEnvs());
const req = (secret?: string) => new Request('http://x/api/lead-sheets/cron', { headers: secret ? { 'x-cron-secret': secret } : {} });

describe('/api/lead-sheets/cron', () => {
  it('runs only with the cron secret', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', '');
    expect((await GET(req('s'))).status).toBe(503);
    vi.stubEnv('AUTOMATION_CRON_SECRET', 's3cret');
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req('no'))).status).toBe(401);
    expect(check).not.toHaveBeenCalled();
    expect((await GET(req('s3cret'))).status).toBe(200);
    expect(check).toHaveBeenCalledOnce();
  });
});
