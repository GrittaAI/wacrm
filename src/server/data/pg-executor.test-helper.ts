/**
 * Test-only: runs the query engine on a real Postgres through
 * node-postgres, the way the app runs it on Aurora through the Data API:
 * `:pN` parameters, tenant work as role `authenticated` with
 * `app.user_id` set (src/server/platform/db withTenant), system work as
 * the owner.
 *
 * Everything happens inside one transaction that the test rolls back;
 * each executed query gets a savepoint, so a failed or rolled-back
 * query (single() on a mutation) behaves like its own transaction.
 */
import { Client } from 'pg';

import { DataClient } from '@/lib/data/builder';
import { createEngine, type SqlParams, type SqlRunner } from './engine';
import { buildSchema, SCHEMA_SQL, type DbSchema } from './schema';

/** `:p1` → `$1` (repeated names reuse their number). */
export function toPositional(sql: string, params: SqlParams) {
  const order: string[] = [];
  const text = sql.replace(/(?<![:\w]):([A-Za-z_]\w*)/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`missing parameter :${name}`);
    let i = order.indexOf(name);
    if (i === -1) i = order.push(name) - 1;
    return `$${i + 1}`;
  });
  return { text, values: order.map((n) => params[n]) };
}

export function databaseConfigured(): boolean {
  return Boolean(process.env.DATA_TEST_DATABASE_URL || process.env.PGHOST);
}

export async function connectTestDb() {
  const client = new Client(
    process.env.DATA_TEST_DATABASE_URL
      ? { connectionString: process.env.DATA_TEST_DATABASE_URL }
      : {}
  );
  await client.connect();
  await client.query('BEGIN');
  const raw = await client.query<{ schema: string }>(SCHEMA_SQL);
  const schema: DbSchema = buildSchema(raw.rows[0].schema);
  /** SQL statements the engine sent, for assertions. */
  const log: string[] = [];

  const runner: SqlRunner = {
    async query(sql, params) {
      log.push(sql);
      const { text, values } = toPositional(sql, params);
      const res = await client.query(text, values);
      return res.rows;
    },
  };

  let sp = 0;
  async function inSavepoint<R>(
    setup: string | null,
    values: unknown[],
    fn: (db: SqlRunner) => Promise<R>
  ): Promise<R> {
    const name = `dq_${++sp}`;
    await client.query(`SAVEPOINT ${name}`);
    try {
      if (setup) await client.query(setup, values);
      const result = await fn(runner);
      await client.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (err) {
      await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      throw err;
    } finally {
      await client.query('RESET ROLE');
      await client.query("SELECT set_config('app.user_id', '', true)");
    }
  }

  const schemaFn = async () => schema;

  return {
    client,
    schema,
    log,
    /** As the signed-in user, RLS on; exposedOnly like /api/data. */
    tenant(userId: string, exposedOnly = true): DataClient {
      return new DataClient(
        createEngine({
          schema: schemaFn,
          exposedOnly,
          run: (fn) =>
            inSavepoint(
              "SELECT set_config('role', 'authenticated', true), set_config('app.user_id', $1, true)",
              [userId],
              fn
            ),
        })
      );
    },
    anon(): DataClient {
      return new DataClient(
        createEngine({
          schema: schemaFn,
          run: (fn) => inSavepoint("SELECT set_config('role', 'anon', true)", [], fn),
        })
      );
    },
    system(): DataClient {
      return new DataClient(
        createEngine({ schema: schemaFn, run: (fn) => inSavepoint(null, [], fn) })
      );
    },
    async close() {
      await client.query('ROLLBACK');
      await client.end();
    },
  };
}
