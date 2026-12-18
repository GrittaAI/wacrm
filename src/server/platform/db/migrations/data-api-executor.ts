import { query, transaction } from '../data-api';
import { LEDGER_DDL, type Executor } from './runner';

/**
 * The Data API treats every `:identifier` in the SQL text as a named
 * parameter, wherever it appears: inside string literals, comments and
 * function bodies too, and right after a digit (`arr[2:n]`). Unbound,
 * it fails with "Cannot find parameter". Migrations take no parameters,
 * so any such token is a bug in the SQL; the `::` cast is fine.
 *
 * Rewrite offenders: `arr[2 : n]`, `to_char(t, 'HH24":"MI')`.
 */
const NAMED_PARAMETER = /(?<!:):(?!:)[A-Za-z_]\w*/g;

export function findNamedParameters(sql: string): string[] {
  return sql.match(NAMED_PARAMETER) ?? [];
}

function assertNoNamedParameters(sql: string): void {
  const found = findNamedParameters(sql);
  if (found.length > 0) {
    throw new Error(
      `statement contains ${found.join(', ')}, which the Data API reads as ` +
        `a named parameter; add spaces around the colon or quote it: ` +
        sql.slice(0, 200)
    );
  }
}

/** Runs migrations against Aurora through the RDS Data API. */
export const dataApiExecutor: Executor = {
  async ensureLedger() {
    await query(LEDGER_DDL);
  },
  async applied() {
    const rows = await query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM public.schema_migrations'
    );
    return new Map(rows.map((r) => [r.name, r.checksum]));
  },
  async inTransaction(statements) {
    // Check every statement before the first one runs.
    statements.forEach(assertNoNamedParameters);
    await transaction(async (tx) => {
      for (const sql of statements) await tx.query(sql);
    });
  },
};
