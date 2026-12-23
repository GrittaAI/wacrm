/**
 * What the query compiler knows about the database: tables, columns and
 * their types, keys, foreign keys and functions of the `public` schema,
 * plus which of them the `authenticated` role may use. Read from
 * pg_catalog in one statement and cached per process.
 *
 * insert/update use has_any_column_privilege so a column-level grant
 * counts (notifications grants UPDATE on read_at only, which Mark all
 * read needs); Postgres itself still refuses every other column.
 *
 * The SQL below must not contain `:name` (the Data API would read it as
 * a parameter); casts use `::`, which is fine.
 */

export const SCHEMA_SQL = `
SELECT json_build_object(
  'tables', (
    SELECT coalesce(json_agg(json_build_object(
      'name', c.relname,
      'kind', c.relkind,
      'select', has_table_privilege('authenticated', c.oid, 'SELECT'),
      'insert', has_any_column_privilege('authenticated', c.oid, 'INSERT'),
      'update', has_any_column_privilege('authenticated', c.oid, 'UPDATE'),
      'delete', has_table_privilege('authenticated', c.oid, 'DELETE'),
      'columns', (
        SELECT coalesce(json_agg(json_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'category', t.typcategory,
          'elemType', CASE WHEN t.typcategory = 'A' AND t.typelem <> 0
                           THEN format_type(t.typelem, NULL) END
        ) ORDER BY a.attnum), '[]'::json)
        FROM pg_attribute a
        JOIN pg_type t ON t.oid = a.atttypid
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      ),
      'primaryKey', (
        SELECT coalesce(json_agg(a.attname ORDER BY k.ord), '[]'::json)
        FROM pg_index i
        CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE i.indrelid = c.oid AND i.indisprimary
      ),
      'uniques', (
        SELECT coalesce(json_agg((
          SELECT json_agg(a.attname ORDER BY a.attname)
          FROM pg_attribute a
          WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey::int2[])
        )), '[]'::json)
        FROM pg_index i
        WHERE i.indrelid = c.oid AND i.indisunique
          AND i.indpred IS NULL AND i.indexprs IS NULL
      )
    )), '[]'::json)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
  ),
  'foreignKeys', (
    SELECT coalesce(json_agg(json_build_object(
      'name', con.conname,
      'table', src.relname,
      'refTable', ref.relname,
      'columns', (
        SELECT json_agg(a.attname ORDER BY k.ord)
        FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
      ),
      'refColumns', (
        SELECT json_agg(a.attname ORDER BY k.ord)
        FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
      )
    )), '[]'::json)
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_namespace sn ON sn.oid = src.relnamespace
    JOIN pg_class ref ON ref.oid = con.confrelid
    JOIN pg_namespace rn ON rn.oid = ref.relnamespace
    WHERE con.contype = 'f' AND sn.nspname = 'public' AND rn.nspname = 'public'
  ),
  'functions', (
    SELECT coalesce(json_agg(json_build_object(
      'name', p.proname,
      'argNames', p.proargnames,
      'argModes', p.proargmodes,
      'inArgTypes', (
        SELECT coalesce(json_agg(format_type(u.t, NULL) ORDER BY u.o), '[]'::json)
        FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS u(t, o)
      ),
      'numDefaults', p.pronargdefaults,
      'returnsSet', p.proretset,
      'returnType', format_type(p.prorettype, NULL),
      'returnKind', CASE
        WHEN p.prorettype = 'void'::regtype THEN 'void'
        WHEN rt.typtype = 'c' OR p.prorettype = 'record'::regtype THEN 'composite'
        ELSE 'scalar' END,
      'execute', has_function_privilege('authenticated', p.oid, 'EXECUTE')
    )), '[]'::json)
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_type rt ON rt.oid = p.prorettype
    WHERE n.nspname = 'public' AND p.prokind = 'f'
  )
)::text AS schema`;

export interface ColumnInfo {
  name: string;
  /** `format_type()` output, usable in `CAST(… AS <type>)`. */
  type: string;
  /** pg_type.typcategory: S string, A array, U user (json…), N numeric… */
  category: string;
  /** Element type of an array column. */
  elemType: string | null;
}

export interface TableInfo {
  name: string;
  kind: string;
  columns: Map<string, ColumnInfo>;
  primaryKey: string[];
  /** Column sets with a unique index (sorted), primary key included. */
  uniques: string[][];
  grants: { select: boolean; insert: boolean; update: boolean; delete: boolean };
}

export interface ForeignKey {
  name: string;
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface FunctionArg {
  name: string;
  type: string;
  hasDefault: boolean;
}

export interface FunctionInfo {
  name: string;
  args: FunctionArg[];
  returnsSet: boolean;
  returnType: string;
  returnKind: 'void' | 'scalar' | 'composite';
  execute: boolean;
}

export interface DbSchema {
  tables: Map<string, TableInfo>;
  foreignKeys: ForeignKey[];
  functions: Map<string, FunctionInfo[]>;
}

interface RawSchema {
  tables: {
    name: string;
    kind: string;
    select: boolean;
    insert: boolean;
    update: boolean;
    delete: boolean;
    columns: ColumnInfo[];
    primaryKey: string[];
    uniques: (string[] | null)[];
  }[];
  foreignKeys: ForeignKey[];
  functions: {
    name: string;
    argNames: string[] | null;
    argModes: string[] | null;
    inArgTypes: string[];
    numDefaults: number;
    returnsSet: boolean;
    returnType: string;
    returnKind: FunctionInfo['returnKind'];
    execute: boolean;
  }[];
}

export function buildSchema(raw: RawSchema | string): DbSchema {
  const r: RawSchema = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const tables = new Map<string, TableInfo>();
  for (const t of r.tables) {
    tables.set(t.name, {
      name: t.name,
      kind: t.kind,
      columns: new Map(t.columns.map((c) => [c.name, c])),
      primaryKey: t.primaryKey,
      uniques: t.uniques.filter((u): u is string[] => Array.isArray(u)),
      grants: {
        select: t.select,
        insert: t.insert,
        update: t.update,
        delete: t.delete,
      },
    });
  }
  const functions = new Map<string, FunctionInfo[]>();
  for (const f of r.functions) {
    // proargnames/proargmodes cover IN and OUT args; keep the inputs.
    const names = f.argNames ?? [];
    const inNames = f.argModes
      ? names.filter((_, i) => ['i', 'b', 'v'].includes(f.argModes![i]))
      : names.slice(0, f.inArgTypes.length);
    const firstDefault = f.inArgTypes.length - f.numDefaults;
    const args = f.inArgTypes.map((type, i) => ({
      name: inNames[i] ?? '',
      type,
      hasDefault: i >= firstDefault,
    }));
    const info: FunctionInfo = {
      name: f.name,
      args,
      returnsSet: f.returnsSet,
      returnType: f.returnType,
      returnKind: f.returnKind,
      execute: f.execute,
    };
    functions.set(f.name, [...(functions.get(f.name) ?? []), info]);
  }
  return { tables, foreignKeys: r.foreignKeys, functions };
}

/** Lazily load once per process; a failed load is retried next time. */
export function cachedSchemaLoader(
  load: () => Promise<string>
): () => Promise<DbSchema> {
  let pending: Promise<DbSchema> | undefined;
  return () => {
    if (!pending) {
      pending = load()
        .then(buildSchema)
        .catch((err) => {
          pending = undefined;
          throw err;
        });
    }
    return pending;
  };
}
