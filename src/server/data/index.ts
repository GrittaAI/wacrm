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
  tenantExecutor,
} from './executors';

export { currentTenant, sessionExecutor, systemExecutor, tenantExecutor } from './executors';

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
 * scopes every query by account itself.
 */
export function createSystemDataClient(): DataClient {
  return new DataClient(systemExecutor());
}
