import 'server-only';

import { cache } from 'react';

import type { DataResponse, Executor, QueryAst } from '@/lib/data/ast';
import { getSession } from '@/server/platform/auth';
import {
  query,
  queryOne,
  transaction,
  uuid,
  NoTenantError,
  withAnonymous,
  withSessionUser,
  type Tenant,
  type Tx,
} from '@/server/platform/db';
import { createEngine, errorResponse, type RunWith, type SqlRunner } from './engine';
import { cachedSchemaLoader, SCHEMA_SQL, type DbSchema } from './schema';

/**
 * Executors that run the query engine on Aurora (RDS Data API):
 *
 *   tenantExecutor()   the signed-in user, RLS on (withSessionUser); 401 without one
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

/**
 * Who the system is acting for, when it isn't a signed-in person: the
 * activity log (migration 078) shows "Automation: <label>" or "AI reply"
 * instead of "System" for the changes made through this client.
 */
export interface SystemActor {
  kind: 'automation' | 'ai' | 'website_form' | 'google_sheet';
  /** The automation's name; shown as is, up to 200 characters. */
  label: string;
}

/**
 * Like systemExecutor (no RLS), but every query runs in its own
 * transaction that first names the actor (app.actor_kind /
 * app.actor_label, read by the activity log's triggers). Costs three
 * more Data API calls per query (BeginTransaction, the set_config
 * statement, CommitTransaction), so only for the writes themselves that
 * show in a card's history (an automation tagging a contact or adding a
 * card); do the reads around them with the plain system client.
 */
export function systemExecutorAs(actor: SystemActor): Executor {
  const label = actor.label.slice(0, 200);
  return createEngine({
    run: (fn) =>
      transaction(async (tx) => {
        await tx.query(
          "SELECT set_config('app.actor_kind', :kind, true) AS kind, set_config('app.actor_label', :label, true) AS label",
          { kind: actor.kind, label }
        );
        return fn(txRunner(tx));
      }),
    schema,
    refreshSchema,
  });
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

const anonymous = createEngine({
  run: (fn) => withAnonymous((tx) => fn(txRunner(tx))),
  schema,
  refreshSchema,
});

/**
 * The signed-in user's id, checked once per request (React cache) so a
 * page that runs several queries verifies the session cookie once.
 */
const currentUserId = cache(async (): Promise<string | null> => {
  const session = await getSession();
  return session?.user.id ?? null;
});

function sessionUserEngine(userId: string, exposedOnly: boolean) {
  return createEngine({
    run: (fn) => withSessionUser(userId, (tx) => fn(txRunner(tx))),
    schema,
    refreshSchema,
    exposedOnly,
  });
}

/**
 * The signed-in user's executor. `exposedOnly` (default true) also
 * refuses tables and functions `authenticated` has no grant on, which
 * is what the browser endpoint needs. The user's account is looked up
 * inside the query's own transaction (withSessionUser), which saves two
 * database trips per query.
 */
export function tenantExecutor(
  opts: { exposedOnly?: boolean } = {}
): Executor {
  const exposedOnly = opts.exposedOnly ?? true;
  return {
    async execute(ast: QueryAst) {
      const userId = await currentUserId();
      if (!userId) return notSignedIn();
      try {
        return await sessionUserEngine(userId, exposedOnly).execute(ast);
      } catch (err) {
        if (err instanceof NoTenantError) return notSignedIn();
        throw err;
      }
    },
  };
}

/** Like Supabase's server client: the user when signed in, else anon. */
export function sessionExecutor(): Executor {
  return {
    async execute(ast: QueryAst) {
      const userId = await currentUserId();
      if (!userId) return anonymous.execute(ast);
      try {
        return await sessionUserEngine(userId, false).execute(ast);
      } catch (err) {
        if (err instanceof NoTenantError) return anonymous.execute(ast);
        throw err;
      }
    },
  };
}
