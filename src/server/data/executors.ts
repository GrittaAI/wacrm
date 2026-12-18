import 'server-only';

import { cache } from 'react';

import type { DataResponse, Executor, QueryAst } from '@/lib/data/ast';
import { getSession } from '@/server/platform/auth';
import {
  query,
  queryOne,
  transaction,
  uuid,
  withAnonymous,
  withTenant,
  type Tenant,
  type Tx,
} from '@/server/platform/db';
import { createEngine, errorResponse, type RunWith, type SqlRunner } from './engine';
import { cachedSchemaLoader, SCHEMA_SQL, type DbSchema } from './schema';

/**
 * Executors that run the query engine on Aurora (RDS Data API):
 *
 *   tenantExecutor()   the signed-in user, RLS on (withTenant); 401 without one
 *   sessionExecutor()  the signed-in user, or role `anon` when signed out
 *   systemExecutor()   no RLS: webhooks, cron, API-key auth (what the
 *                      Supabase service-role client did)
 */

let loader: () => Promise<DbSchema> = makeLoader();
let lastRefresh = 0;
const REFRESH_EVERY_MS = 30_000;

function makeLoader() {
  return cachedSchemaLoader(async () => {
    const row = await queryOne<{ schema: string }>(SCHEMA_SQL);
    if (!row) throw new Error('schema query returned nothing');
    return row.schema;
  });
}

const schema = () => loader();

/** Reload the schema (at most every 30 s) after a name wasn't found. */
function refreshSchema() {
  const now = Date.now();
  if (now - lastRefresh < REFRESH_EVERY_MS) return;
  lastRefresh = now;
  loader = makeLoader();
}

const txRunner = (tx: Tx): SqlRunner => ({
  query: (sql, params) => tx.query(sql, params),
});

const systemRun: RunWith = (fn, atomic) =>
  atomic
    ? transaction((tx) => fn(txRunner(tx)))
    : fn({ query: (sql, params) => query(sql, params) });

const system = createEngine({ run: systemRun, schema, refreshSchema });

export function systemExecutor(): Executor {
  return system;
}

const notSignedIn = (): DataResponse =>
  errorResponse(
  {
    message: 'Not signed in',
    code: 'PGRST301',
    details: null,
    hint: null,
  },
  401
);

/**
 * The caller's user id and account id, once per request. The account
 * comes from `profiles.account_id` (read without RLS: it is the user's
 * own row, looked up by the verified session's id).
 */
export const currentTenant = cache(async (): Promise<Tenant | null> => {
  const session = await getSession();
  if (!session) return null;
  const row = await queryOne<{ account_id: string | null }>(
    'SELECT account_id FROM public.profiles WHERE user_id = :user_id',
    { user_id: uuid(session.user.id) }
  );
  if (!row?.account_id) return null;
  return { userId: session.user.id, accountId: row.account_id };
});

function tenantEngine(tenant: Tenant, exposedOnly: boolean) {
  return createEngine({
    run: (fn) => withTenant(tenant, (tx) => fn(txRunner(tx))),
    schema,
    refreshSchema,
    exposedOnly,
  });
}

const anonymous = createEngine({
  run: (fn) => withAnonymous((tx) => fn(txRunner(tx))),
  schema,
  refreshSchema,
});

/**
 * The signed-in user's executor. `exposedOnly` (default true) also
 * refuses tables and functions `authenticated` has no grant on, which
 * is what the browser endpoint needs.
 */
export function tenantExecutor(
  opts: { exposedOnly?: boolean } = {}
): Executor {
  const exposedOnly = opts.exposedOnly ?? true;
  return {
    async execute(ast: QueryAst) {
      const tenant = await currentTenant();
      if (!tenant) return notSignedIn();
      return tenantEngine(tenant, exposedOnly).execute(ast);
    },
  };
}

/** Like Supabase's server client: the user when signed in, else anon. */
export function sessionExecutor(): Executor {
  return {
    async execute(ast: QueryAst) {
      const tenant = await currentTenant();
      if (!tenant) return anonymous.execute(ast);
      return tenantEngine(tenant, false).execute(ast);
    },
  };
}
