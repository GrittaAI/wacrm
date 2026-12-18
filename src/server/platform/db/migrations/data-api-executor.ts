import { query, transaction } from '../data-api';
import { LEDGER_DDL, type Executor } from './runner';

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
    await transaction(async (tx) => {
      for (const sql of statements) await tx.query(sql);
    });
  },
};
