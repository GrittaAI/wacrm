import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { QueryAst } from '@/lib/data/ast';
import { DataClient } from '@/lib/data/builder';

const execute = vi.fn();
const tenantExecutor = vi.fn(() => ({ execute }));
vi.mock('@/server/data', () => ({ tenantExecutor }));

const { POST } = await import('./route');

/** A real AST, as the browser builder produces it. */
async function astOf(
  build: (db: DataClient) => PromiseLike<unknown>
): Promise<QueryAst> {
  let captured: QueryAst | undefined;
  const db = new DataClient({
    async execute(ast) {
      captured = ast;
      return {
        data: null,
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
      };
    },
  });
  await build(db);
  return JSON.parse(JSON.stringify(captured));
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/data', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-wacrm-data': '1',
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  execute.mockReset();
  tenantExecutor.mockClear();
});

describe('POST /api/data', () => {
  it('runs a valid AST as the signed-in user and returns the envelope', async () => {
    execute.mockResolvedValue({
      data: [{ id: 1 }],
      error: null,
      count: 1,
      status: 200,
      statusText: 'OK',
    });
    const ast = await astOf((db) =>
      db.from('contacts').select('id').eq('id', 1)
    );
    const res = await POST(post(ast));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: [{ id: 1 }], count: 1 });
    // Browser path: default executor options (exposed objects only).
    expect(tenantExecutor).toHaveBeenCalledWith();
    expect(execute).toHaveBeenCalledWith(ast);
  });

  it('passes a 401 through when nobody is signed in', async () => {
    execute.mockResolvedValue({
      data: null,
      error: {
        message: 'Not signed in',
        code: 'PGRST301',
        details: null,
        hint: null,
      },
      count: null,
      status: 401,
      statusText: '',
    });
    const res = await POST(
      post(await astOf((db) => db.from('contacts').select()))
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('PGRST301');
  });

  it('turns 204 into 200 so the JSON envelope survives', async () => {
    execute.mockResolvedValue({
      data: null,
      error: null,
      count: null,
      status: 204,
      statusText: '',
    });
    const res = await POST(
      post(await astOf((db) => db.from('tags').delete().eq('id', 'x')))
    );
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe(204);
  });

  it('refuses requests without the data client header', async () => {
    const res = await POST(post({}, { 'x-wacrm-data': '' }));
    expect(res.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses cross-site requests', async () => {
    const ast = await astOf((db) => db.from('contacts').select());
    const res = await POST(post(ast, { 'sec-fetch-site': 'cross-site' }));
    expect(res.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses non-JSON bodies', async () => {
    const res = await POST(post('x', { 'content-type': 'text/plain' }));
    expect(res.status).toBe(415);
  });

  it.each([
    ['broken JSON', '{'],
    ['SQL instead of an AST', { sql: 'select * from contacts' }],
    ['an unknown query kind', { v: 1, kind: 'raw', target: 'contacts' }],
  ])('rejects %s with 400', async (_, body) => {
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('PGRST100');
    expect(execute).not.toHaveBeenCalled();
  });

  it('hides internal errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    execute.mockRejectedValue(
      new Error('connection to arn:aws:rds:... failed')
    );
    const res = await POST(
      post(await astOf((db) => db.from('contacts').select()))
    );
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('arn:aws');
    spy.mockRestore();
  });
});
