import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../data-api', () => ({ query: vi.fn(), transaction: vi.fn() }));

import { findNamedParameters } from './data-api-executor';
import { splitSqlStatements } from './split-sql';

describe('findNamedParameters', () => {
  it('flags :name anywhere, including after a digit and in literals', () => {
    expect(findNamedParameters('SELECT a[2:n]')).toEqual([':n']);
    expect(findNamedParameters("SELECT 'HH24:MI'")).toEqual([':MI']);
    expect(findNamedParameters('-- returns consumed:true')).toEqual([':true']);
  });

  it('allows casts and spaced slices', () => {
    expect(findNamedParameters("SELECT '1'::int, a[2 : n]")).toEqual([]);
    expect(findNamedParameters('SELECT \'HH24":"MI\'')).toEqual([]);
  });
});

// Every statement the migration job sends must survive the Data API.
describe.each(['db/bootstrap', 'supabase/migrations'])('%s', (dir) => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
  it.each(files)('%s has no Data API named parameters', (file) => {
    const sql = readFileSync(join(dir, file), 'utf8');
    const offenders = splitSqlStatements(sql).flatMap(findNamedParameters);
    expect(offenders).toEqual([]);
  });
});
