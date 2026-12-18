/**
 * Serialisable query AST: what the chainable builder (./builder.ts)
 * produces and what an executor runs. In the browser it travels as the
 * JSON body of `POST /api/data`; on the server it goes straight to the
 * compiler (src/server/data/compile.ts). It never contains SQL: only
 * names (checked against the live schema before use) and values (always
 * sent as bound parameters).
 */

export const AST_VERSION = 1;

/** Upper bound on rows returned by one read, like PostgREST's max-rows. */
export const MAX_ROWS = 1000;

/** A JSON value as it appears in filters and payloads. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * `col`, or a JSON path into a json/jsonb column: `payload->>key`,
 * `meta->a->>b`. Each step is `->` (json) or `->>` (text).
 */
export interface ColumnRef {
  name: string;
  json?: { arrow: '->' | '->>'; key: string }[];
}

export type SelectItem =
  | { type: 'star' }
  | {
      type: 'column';
      column: ColumnRef;
      alias?: string;
      cast?: string;
    }
  | {
      type: 'embed';
      /** Table to embed (a table name in the public schema). */
      relation: string;
      /** Key of the embedded value in each row; defaults to `relation`. */
      alias?: string;
      /** `table!hint(...)`: a foreign key constraint name or FK column. */
      hint?: string;
      /** `table!inner(...)`: drop parent rows without a match. */
      inner: boolean;
      select: SelectItem[];
    };

export type FilterOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'like'
  | 'ilike'
  | 'is'
  | 'in'
  | 'cs'
  | 'cd'
  | 'ov';

export const FILTER_OPS: readonly FilterOp[] = [
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'ilike',
  'is',
  'in',
  'cs',
  'cd',
  'ov',
];

/**
 * One comparison. `value` is:
 *  - `is`: null | true | false | 'unknown'
 *  - `in`: an array of scalars
 *  - `cs` / `cd` / `ov`: an array, an object (json columns) or a
 *    Postgres literal string such as `{a,b}`
 *  - everything else: a scalar (strings are cast to the column's type)
 */
export interface Condition {
  type: 'cond';
  column: ColumnRef;
  op: FilterOp;
  value: JsonValue;
  negate?: boolean;
}

export interface Logic {
  type: 'and' | 'or';
  items: FilterNode[];
  negate?: boolean;
}

export type FilterNode = Condition | Logic;

/**
 * A filter applies to the root table (`path: []`) or to an embedded
 * resource, named by its alias path (`.eq('contact.name', …)` →
 * `path: ['contact']`).
 */
export interface Filter {
  path: string[];
  node: FilterNode;
}

export interface Order {
  path: string[];
  column: ColumnRef;
  ascending: boolean;
  nullsFirst?: boolean;
}

export interface Paging {
  path: string[];
  limit?: number;
  offset?: number;
}

export type QueryKind =
  | 'select'
  | 'insert'
  | 'update'
  | 'upsert'
  | 'delete'
  | 'rpc';

export interface QueryAst {
  v: typeof AST_VERSION;
  kind: QueryKind;
  /** Table (or function, for `rpc`) in the public schema. */
  target: string;
  /**
   * Columns to return. For mutations, `undefined` means no
   * `.select()` was chained (return nothing, like `return=minimal`).
   */
  select?: SelectItem[];
  filters: Filter[];
  order: Order[];
  paging: Paging[];
  count?: 'exact';
  head?: boolean;
  /** `single()` → 'one', `maybeSingle()` → 'maybe'. */
  cardinality?: 'one' | 'maybe';
  /** insert/upsert: rows; update: one object; rpc: named arguments. */
  payload?: JsonValue;
  onConflict?: string[];
  ignoreDuplicates?: boolean;
  /** insert/upsert: missing keys become NULL (default) or DEFAULT. */
  defaultToNull?: boolean;
}

/** Postgres-style error, the shape of supabase-js's PostgrestError. */
export interface DataError {
  message: string;
  code: string;
  details: string | null;
  hint: string | null;
}

export interface DataResponse<T = unknown> {
  data: T | null;
  error: DataError | null;
  count: number | null;
  status: number;
  statusText: string;
}

/** Runs an AST: over HTTP in the browser, against Postgres on the server. */
export interface Executor {
  execute(ast: QueryAst): Promise<DataResponse>;
}
