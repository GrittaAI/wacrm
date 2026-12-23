import { NextResponse, after } from 'next/server';

import { DATA_CLIENT_HEADER } from '@/lib/data/client';
import { InvalidAstError, validateAst } from '@/lib/data/validate';
import { BrowserPolicyError, assertBrowserAllowed } from '@/lib/data/browser-policy';
import { UnsupportedQueryError } from '@/lib/data/select-parser';
import { createSystemDataClient, currentTenant, tenantExecutor } from '@/server/data';
import { flushNotifications } from '@/lib/notifications/team';

/** Tables whose writes can notify teammates (migrations 027, 055, 072). */
const NOTIFYING_TABLES = new Set(['conversations', 'deals', 'coaching_clients']);

/**
 * Browser transport of the data client (src/lib/data/client.ts).
 *
 * Body: a query AST (src/lib/data/ast.ts), never SQL. It runs as the
 * signed-in user under row-level security (role `authenticated`,
 * auth.uid() = the session's user), on tables and functions granted to
 * `authenticated` only, at most 1000 rows per read: the same model as
 * Supabase's anon key + RLS. Response: `{ data, error, count, status,
 * statusText }`, the supabase-js response shape.
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function fail(status: number, message: string, code: string) {
  return NextResponse.json(
    {
      data: null,
      error: { message, code, details: null, hint: null },
      count: null,
      status,
      statusText: '',
    },
    { status }
  );
}

export async function POST(request: Request) {
  // Cookie-authenticated, so guard against cross-site posts: browsers
  // only send this header from same-origin script (it needs a CORS
  // preflight we never grant), and only JSON is accepted.
  if (request.headers.get(DATA_CLIENT_HEADER) !== '1') {
    return fail(403, 'Missing data client header', 'PGRST000');
  }
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    return fail(403, 'Cross-site data requests are not allowed', 'PGRST000');
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return fail(415, 'Expected application/json', 'PGRST000');
  }

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return fail(413, 'Request body too large', 'PGRST000');
  }
  let ast;
  try {
    ast = validateAst(JSON.parse(text));
  } catch (err) {
    if (
      err instanceof SyntaxError ||
      err instanceof InvalidAstError ||
      err instanceof UnsupportedQueryError
    ) {
      return fail(400, err.message, 'PGRST100');
    }
    throw err;
  }

  // Secrets stay on the server whatever the caller's role
  // (src/lib/data/browser-policy.ts).
  try {
    assertBrowserAllowed(ast);
  } catch (err) {
    if (err instanceof BrowserPolicyError) {
      return fail(403, err.message, '42501');
    }
    throw err;
  }

  try {
    const result = await tenantExecutor().execute(ast);
    // Assigning a conversation, a deal or a coaching client, or changing
    // a conversation's status, creates notifications in the same
    // transaction (database triggers); send them to their recipients
    // once the response is out.
    if (NOTIFYING_TABLES.has(ast.target) && ast.kind !== 'select' && !result.error) {
      after(async () => {
        const tenant = await currentTenant();
        if (tenant) await flushNotifications(createSystemDataClient(), tenant.accountId);
      });
    }
    // 204 can't carry the JSON envelope; the real status is in the body.
    const status = !result.status || result.status === 204 ? 200 : result.status;
    return NextResponse.json(result, { status });
  } catch (err) {
    console.error('[api/data] query failed:', err);
    return fail(500, 'Internal error', 'PGRST000');
  }
}
