import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitSqlStatements } from './split-sql';

describe('splitSqlStatements', () => {
  it('splits on top-level semicolons and trims', () => {
    expect(splitSqlStatements('SELECT 1;\n  SELECT 2 ;')).toEqual([
      'SELECT 1',
      'SELECT 2',
    ]);
  });

  it('drops comment-only and empty statements', () => {
    expect(
      splitSqlStatements('-- header\n;\n/* note */ ;SELECT 1; -- trailing')
    ).toEqual(['SELECT 1']);
  });

  it('ignores semicolons inside strings, identifiers and comments', () => {
    const sql = `INSERT INTO t VALUES ('a;b', 'it''s; fine');
SELECT "weird;name" FROM t; -- x; y
SELECT 1 /* a; /* nested; */ b; */;`;
    expect(splitSqlStatements(sql)).toHaveLength(3);
  });

  it('handles E-strings with backslash escapes', () => {
    expect(splitSqlStatements(`SELECT E'a\\';b'; SELECT 2;`)).toEqual([
      `SELECT E'a\\';b'`,
      'SELECT 2',
    ]);
  });

  it('keeps function bodies and DO blocks whole, including tagged quotes', () => {
    const sql = `CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1;
  RETURN 2;
END;
$$;
DO $f$ BEGIN RAISE NOTICE 'x;y'; END $f$;
SELECT $1;`;
    const out = splitSqlStatements(sql);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatch(/^CREATE FUNCTION[\s\S]*END;\n\$\$$/);
    expect(out[1]).toMatch(/^DO \$f\$/);
    expect(out[2]).toBe('SELECT $1');
  });

  it('throws on unterminated quotes rather than guessing', () => {
    expect(() => splitSqlStatements("SELECT 'oops;")).toThrow(/Unterminated/);
    expect(() => splitSqlStatements('DO $$ BEGIN; END;')).toThrow(
      /Unterminated/
    );
  });

  it('splits every repository migration without error', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const stmts = splitSqlStatements(readFileSync(join(dir, f), 'utf8'));
      expect(stmts.length, f).toBeGreaterThan(0);
    }
  });
});
