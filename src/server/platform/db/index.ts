import 'server-only';

/**
 * Database module: the only way server code reaches Postgres.
 *
 *   withTenant(tenant, tx => ...)    work done for a signed-in user (RLS on)
 *   query / queryOne / transaction   system work only (webhooks, cron)
 *
 * Feature code imports from "@/server/platform/db", never from the AWS SDK.
 */
export { query, queryOne, transaction, withTenant } from './data-api';
export type { QueryOptions, Tenant, Tx } from './data-api';
export { decimal, json, uuid } from './params';
export type { SqlParams, SqlValue, TypedValue } from './params';
