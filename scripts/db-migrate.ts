/**
 * Apply database migrations to Aurora through the RDS Data API.
 *
 *   DB_CLUSTER_ARN=… DB_SECRET_ARN=… AWS_REGION=ap-south-1 npm run db:migrate
 *   npm run db:migrate -- --print   # print every statement, touch nothing
 *
 * Order: db/bootstrap/*.sql (idempotent, re-run every time), then
 * supabase/migrations/*.sql (each applied once, tracked in
 * public.schema_migrations).
 *
 * Imports the db module's internals directly: its public index is
 * `server-only`, which refuses to load outside the Next.js server.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataApiExecutor } from '../src/server/platform/db/migrations/data-api-executor';
import {
  runMigrations,
  type MigrationFile,
} from '../src/server/platform/db/migrations/runner';
import { splitSqlStatements } from '../src/server/platform/db/migrations/split-sql';

function load(dir: string, repeatable: boolean): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({
      name: `${dir}/${f}`,
      sql: readFileSync(join(dir, f), 'utf8'),
      repeatable,
    }));
}

async function main() {
  const files = [
    ...load('db/bootstrap', true),
    ...load('supabase/migrations', false),
  ];

  // Dry run: the exact statements the Data API would receive, one per
  // `;` line. CI pipes this into psql to prove the split is lossless.
  if (process.argv.includes('--print')) {
    for (const f of files) {
      process.stdout.write(`-- ${f.name}\n`);
      for (const stmt of splitSqlStatements(f.sql))
        process.stdout.write(`${stmt}\n;\n`);
    }
    return;
  }

  const res = await runMigrations(files, dataApiExecutor, (m) =>
    console.log(m)
  );
  console.log(
    `done: ${res.applied.length} applied, ${res.skipped.length} already up to date`
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
