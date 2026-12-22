import {
  BeginTransactionCommand,
  CommitTransactionCommand,
  ExecuteStatementCommand,
  RDSDataClient,
  RollbackTransactionCommand,
} from '@aws-sdk/client-rds-data';
import { toSqlParameters, uuid, type SqlParams } from './params';

/**
 * Server-only access to Aurora PostgreSQL through the RDS Data API.
 *
 * Tenant isolation is enforced by Postgres row-level security, not only
 * by the queries we write: `withTenant()` opens a transaction, switches
 * to the `authenticated` role and sets `app.user_id` / `app.account_id`
 * for it. The policies (through `auth.uid()`, see db/bootstrap) only
 * return rows of accounts that user belongs to, so code that forgets an
 * `account_id` filter still can't reach another coach's data.
 *
 * `query()` without a tenant runs outside RLS context and is for
 * system work only (cron, webhooks resolving which account a message
 * belongs to, migrations).
 */

interface DbConfig {
  resourceArn: string;
  secretArn: string;
  database: string;
  region?: string;
}

function readConfig(): DbConfig {
  const resourceArn = process.env.DB_CLUSTER_ARN;
  const secretArn = process.env.DB_SECRET_ARN;
  if (!resourceArn || !secretArn) {
    throw new Error(
      'DB_CLUSTER_ARN and DB_SECRET_ARN must be set to reach the database.'
    );
  }
  return {
    resourceArn,
    secretArn,
    database: process.env.DB_NAME || 'wacrm',
    region: process.env.DB_REGION || process.env.AWS_REGION,
  };
}

let cached: { client: RDSDataClient; config: DbConfig } | undefined;

function getDb() {
  if (!cached) {
    const config = readConfig();
    cached = { client: new RDSDataClient({ region: config.region }), config };
  }
  return cached;
}

/** For tests: drop the cached client so a new config/mocked client is picked up. */
export function resetDbForTests(client?: RDSDataClient) {
  cached = client ? { client, config: readConfig() } : undefined;
}

/**
 * Aurora pauses after idling (see infra `dbAutoPauseSeconds`). While it
 * wakes up (~15 s) the Data API answers `DatabaseResumingException`;
 * retry those, and only those, until it is back. Only the first call of
 * a unit of work can meet a paused cluster, so statements inside an
 * open transaction aren't retried (a retry there could run them twice).
 */
const RESUME_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 8_000, 8_000];

export async function whileResuming<T>(
  call: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms))
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const resuming =
        (err as { name?: string } | null)?.name === 'DatabaseResumingException';
      if (!resuming || attempt >= RESUME_DELAYS_MS.length) throw err;
      await sleep(RESUME_DELAYS_MS[attempt]);
    }
  }
}

export interface QueryOptions {
  transactionId?: string;
}

/** Run one statement. Rows come back as plain objects keyed by column. */
export async function query<T = Record<string, unknown>>(
  sql: string,
  params?: SqlParams,
  opts: QueryOptions = {}
): Promise<T[]> {
  const { client, config } = getDb();
  const command = new ExecuteStatementCommand({
    resourceArn: config.resourceArn,
    secretArn: config.secretArn,
    database: config.database,
    sql,
    parameters: toSqlParameters(params),
    transactionId: opts.transactionId,
    formatRecordsAs: 'JSON',
  });
  const res = opts.transactionId
    ? await client.send(command)
    : await whileResuming(() => client.send(command));
  return res.formattedRecords ? (JSON.parse(res.formattedRecords) as T[]) : [];
}

/** First row or null. */
export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  params?: SqlParams,
  opts?: QueryOptions
): Promise<T | null> {
  const rows = await query<T>(sql, params, opts);
  return rows[0] ?? null;
}

export interface Tx {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParams
  ): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParams
  ): Promise<T | null>;
}

/** Run `fn` in one transaction; commit on success, roll back on throw. */
export async function transaction<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
  const { client, config } = getDb();
  const { transactionId } = await whileResuming(() =>
    client.send(
      new BeginTransactionCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        database: config.database,
      })
    )
  );
  if (!transactionId)
    throw new Error('Data API did not return a transaction id');

  const tx: Tx = {
    query: (sql, params) => query(sql, params, { transactionId }),
    queryOne: (sql, params) => queryOne(sql, params, { transactionId }),
  };

  try {
    const result = await fn(tx);
    await client.send(
      new CommitTransactionCommand({
        resourceArn: config.resourceArn,
        secretArn: config.secretArn,
        transactionId,
      })
    );
    return result;
  } catch (err) {
    await client
      .send(
        new RollbackTransactionCommand({
          resourceArn: config.resourceArn,
          secretArn: config.secretArn,
          transactionId,
        })
      )
      .catch(() => {
        // Keep the original error; the Data API expires abandoned
        // transactions after 3 minutes anyway.
      });
    throw err;
  }
}

export interface Tenant {
  accountId: string;
  userId: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Run `fn` as `tenant`: one transaction as the `authenticated` role, with
 * the RLS settings applied via `set_config(..., true)`. Both end with the
 * transaction.
 */
export async function withTenant<R>(
  tenant: Tenant,
  fn: (tx: Tx) => Promise<R>
): Promise<R> {
  if (!UUID_RE.test(tenant.accountId) || !UUID_RE.test(tenant.userId)) {
    throw new Error('withTenant needs a valid account id and user id');
  }
  return transaction(async (tx) => {
    // Role first: the policies are written `TO authenticated`, and the
    // connecting user owns the tables, so without the switch RLS would
    // not apply at all.
    // One trip for the role and both settings (set_config('role', …, true)
    // is SET LOCAL ROLE). Distinct aliases: the Data API's JSON result
    // format rejects a result with two columns of the same name.
    await tx.query(
      "SELECT set_config('role', 'authenticated', true) AS role, set_config('app.user_id', :user_id::text, true) AS user_id, set_config('app.account_id', :account_id::text, true) AS account_id",
      { account_id: uuid(tenant.accountId), user_id: uuid(tenant.userId) }
    );
    return fn(tx);
  });
}

/** The signed-in user has no account yet (no profile, or no account on it). */
export class NoTenantError extends Error {
  constructor() {
    super('No account for this user');
    this.name = 'NoTenantError';
  }
}

/**
 * Like withTenant, for a signed-in user whose account isn't known yet:
 * looks the account up and switches to it in the same trip, so a request
 * costs four Data API calls (begin, this, the query, commit) instead of
 * six. The profile row is read with the connection's own rights (no RLS:
 * it is the user's own row, by the verified session's id), and only then
 * does the role become `authenticated`. With no account, nothing is set
 * and NoTenantError rolls the transaction back.
 */
export async function withSessionUser<R>(
  userId: string,
  fn: (tx: Tx, tenant: Tenant) => Promise<R>
): Promise<R> {
  if (!UUID_RE.test(userId)) {
    throw new Error('withSessionUser needs a valid user id');
  }
  return transaction(async (tx) => {
    const row = await tx.queryOne<{ account_id: string | null }>(
      "SELECT set_config('role', 'authenticated', true) AS role, set_config('app.user_id', p.user_id::text, true) AS user_id, set_config('app.account_id', p.account_id::text, true) AS account_id FROM public.profiles p WHERE p.user_id = :user_id AND p.account_id IS NOT NULL",
      { user_id: uuid(userId) }
    );
    if (!row?.account_id || !UUID_RE.test(row.account_id)) throw new NoTenantError();
    return fn(tx, { userId, accountId: row.account_id });
  });
}

/**
 * Run `fn` as the `anon` role, for requests without a signed-in user
 * (e.g. peeking at an invitation before signing in). No `app.user_id`,
 * so auth.uid() is null; only what is granted to `anon` is reachable.
 */
export async function withAnonymous<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
  return transaction(async (tx) => {
    await tx.query('SET LOCAL ROLE anon');
    return fn(tx);
  });
}
