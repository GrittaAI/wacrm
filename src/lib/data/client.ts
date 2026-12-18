import type { DataResponse, Executor, QueryAst } from './ast';
import { DataClient } from './builder';

/**
 * Browser data client. Same builder as on the server; queries travel as
 * a JSON AST to `POST /api/data`, which runs them as the signed-in user
 * with row-level security (src/app/api/data/route.ts). No SQL and no
 * credentials live in the browser: the session cookie identifies the
 * user.
 */

export const DATA_ENDPOINT = '/api/data';
/** Custom header: forces a CORS preflight, so other sites can't post. */
export const DATA_CLIENT_HEADER = 'x-wacrm-data';

export const fetchExecutor = (
  endpoint = DATA_ENDPOINT,
  fetchImpl: typeof fetch = (...args) => fetch(...args)
): Executor => ({
  async execute(ast: QueryAst): Promise<DataResponse> {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [DATA_CLIENT_HEADER]: '1',
      },
      credentials: 'same-origin',
      body: JSON.stringify(ast),
    });
    let body: Partial<DataResponse> | null = null;
    try {
      body = (await res.json()) as Partial<DataResponse>;
    } catch {
      body = null;
    }
    if (!body || typeof body !== 'object' || !('data' in body)) {
      return {
        data: null,
        error: {
          message: `Data request failed (${res.status})`,
          code: String(res.status),
          details: null,
          hint: null,
        },
        count: null,
        status: res.status,
        statusText: res.statusText,
      };
    }
    return {
      data: body.data ?? null,
      error: body.error ?? null,
      count: body.count ?? null,
      status: body.status ?? res.status,
      statusText: body.statusText ?? res.statusText,
    };
  },
});

let browserClient: DataClient | undefined;

/** The shared browser client. */
export function createDataClient(): DataClient {
  if (!browserClient) browserClient = new DataClient(fetchExecutor());
  return browserClient;
}

export type { DataClient };
