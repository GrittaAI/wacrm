import { createHash } from 'node:crypto';
import { splitSqlStatements } from './split-sql';

/**
 * Applies SQL migration files in order, once each, recording them in
 * `public.schema_migrations`.
 *
 * Kept independent of the transport: the runner talks to an `Executor`,
 * so the same logic runs against Aurora through the Data API
 * (scripts/db-migrate.ts) and is unit-tested with a fake.
 */

export interface MigrationFile {
  /** Stable identity, e.g. "supabase/migrations/001_initial_schema.sql". */
  name: string;
  sql: string;
  /**
   * Re-applied on every run (idempotent bootstrap); never recorded as
   * done. Changing it is expected.
   */
  repeatable?: boolean;
}

export interface Executor {
  /** Run statements in one transaction, in order. */
  inTransaction(statements: string[]): Promise<void>;
  /** Names + checksums of migrations already applied. */
  applied(): Promise<Map<string, string>>;
  /** Create the bookkeeping table if needed. */
  ensureLedger(): Promise<void>;
}

export const LEDGER_DDL = `CREATE TABLE IF NOT EXISTS public.schema_migrations (
  name TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

export function checksum(sql: string): string {
  return createHash('sha256').update(sql).digest('hex');
}

/** Single quotes doubled: the only escaping a standard SQL string needs. */
function literal(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

export interface RunResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(
  files: MigrationFile[],
  exec: Executor,
  log: (msg: string) => void = () => {}
): Promise<RunResult> {
  await exec.ensureLedger();
  const done = await exec.applied();
  const result: RunResult = { applied: [], skipped: [] };

  for (const file of files) {
    const sum = checksum(file.sql);
    const previous = done.get(file.name);

    if (!file.repeatable && previous !== undefined) {
      if (previous !== sum) {
        throw new Error(
          `${file.name} changed after it was applied (checksum mismatch). ` +
            'Add a new migration instead of editing an applied one.'
        );
      }
      result.skipped.push(file.name);
      continue;
    }

    const statements = splitSqlStatements(file.sql);
    if (!file.repeatable) {
      statements.push(
        `INSERT INTO public.schema_migrations (name, checksum) VALUES (${literal(file.name)}, ${literal(sum)})`
      );
    }
    log(`applying ${file.name} (${statements.length} statements)`);
    try {
      await exec.inTransaction(statements);
    } catch (err) {
      throw new Error(`${file.name} failed: ${(err as Error).message}`, {
        cause: err,
      });
    }
    result.applied.push(file.name);
  }

  return result;
}
