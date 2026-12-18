import { describe, expect, it } from 'vitest';
import {
  checksum,
  runMigrations,
  type Executor,
  type MigrationFile,
} from './runner';

function fakeExecutor(already: Record<string, string> = {}) {
  const ran: string[][] = [];
  const exec: Executor = {
    ensureLedger: async () => {},
    applied: async () => new Map(Object.entries(already)),
    inTransaction: async (stmts) => {
      ran.push(stmts);
    },
  };
  return { exec, ran };
}

const a: MigrationFile = { name: '001_a.sql', sql: 'CREATE TABLE a (id int);' };
const b: MigrationFile = {
  name: '002_b.sql',
  sql: 'CREATE TABLE b (id int); INSERT INTO b VALUES (1);',
};

describe('runMigrations', () => {
  it('applies pending files in order and records each', async () => {
    const { exec, ran } = fakeExecutor();
    const res = await runMigrations([a, b], exec);
    expect(res.applied).toEqual(['001_a.sql', '002_b.sql']);
    expect(ran[1].slice(0, 2)).toEqual([
      'CREATE TABLE b (id int)',
      'INSERT INTO b VALUES (1)',
    ]);
    expect(ran[1].at(-1)).toContain('INSERT INTO public.schema_migrations');
    expect(ran[1].at(-1)).toContain(checksum(b.sql));
  });

  it('skips files already applied with the same checksum', async () => {
    const { exec, ran } = fakeExecutor({ '001_a.sql': checksum(a.sql) });
    const res = await runMigrations([a, b], exec);
    expect(res).toEqual({ applied: ['002_b.sql'], skipped: ['001_a.sql'] });
    expect(ran).toHaveLength(1);
  });

  it('refuses to continue when an applied file was edited', async () => {
    const { exec } = fakeExecutor({ '001_a.sql': 'stale' });
    await expect(runMigrations([a], exec)).rejects.toThrow(
      /changed after it was applied/
    );
  });

  it('re-runs repeatable files every time without recording them', async () => {
    const boot: MigrationFile = {
      name: '000_boot.sql',
      sql: 'SELECT 1;',
      repeatable: true,
    };
    const { exec, ran } = fakeExecutor({ '000_boot.sql': 'anything' });
    await runMigrations([boot], exec);
    expect(ran).toEqual([['SELECT 1']]);
  });

  it('names the failing file', async () => {
    const exec: Executor = {
      ensureLedger: async () => {},
      applied: async () => new Map(),
      inTransaction: async () => {
        throw new Error('syntax error');
      },
    };
    await expect(runMigrations([a], exec)).rejects.toThrow(
      '001_a.sql failed: syntax error'
    );
  });

  it('escapes quotes in recorded names', async () => {
    const { exec, ran } = fakeExecutor();
    await runMigrations([{ name: "o'brien.sql", sql: 'SELECT 1;' }], exec);
    expect(ran[0].at(-1)).toContain("'o''brien.sql'");
  });
});
