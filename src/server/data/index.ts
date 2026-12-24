import 'server-only';

/**
 * Server data access: a PostgREST-compatible query engine over Aurora.
 *
 *   const db = await createServerDataClient();   // signed-in user, RLS on
 *   const { data, error } = await db.from('contacts').select('id, name');
 *
 *   const sys = createSystemDataClient();        // no RLS: webhooks, cron
 *
 * See docs/data.md for the supported surface and the security model.
 */
import { DataClient } from '@/lib/data/builder';
import {
  sessionExecutor,
  systemExecutor,
  systemExecutorAs,
  tenantExecutor,
  type SystemActor,
} from './executors';

export {
  currentTenant,
  sessionExecutor,
  systemExecutor,
  systemExecutorAs,
  tenantExecutor,
} from './executors';
export type { SystemActor } from './executors';

/**
 * Client for server components, route handlers and server actions: runs
 * as the signed-in user (RLS as `authenticated`), or as `anon` when
 * signed out, like the Supabase server client did.
 */
export async function createServerDataClient(): Promise<DataClient> {
  return new DataClient(sessionExecutor());
}

/** Client that requires a signed-in user (errors 401 otherwise). */
export function createTenantDataClient(): DataClient {
  return new DataClient(tenantExecutor({ exposedOnly: false }));
}

/**
 * Bypasses row-level security, like the Supabase service-role client.
 * Only for code that has no user (webhooks, cron, API-key requests) and
 * scopes every query by account itself. Pass `actor` when the work is
 * an automation's, so the activity log names it (migration 078).
 */
export function createSystemDataClient(opts: { actor?: SystemActor } = {}): DataClient {
  return new DataClient(opts.actor ? systemExecutorAs(opts.actor) : systemExecutor());
}
