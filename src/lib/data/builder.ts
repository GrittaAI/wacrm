/* eslint-disable @typescript-eslint/no-explicit-any --
 * Rows are untyped, as they were with the untyped Supabase client:
 * call sites narrow them where they use them. */
import {
  AST_VERSION,
  type DataError,
  type DataResponse,
  type Executor,
  type Filter,
  type FilterNode,
  type FilterOp,
  type JsonValue,
  type QueryAst,
  type QueryKind,
} from './ast';
import { parseFilterValue, parseLogic, parseOperator } from './or-parser';
import {
  assertIdent,
  parseColumnRef,
  parseSelect,
  UnsupportedQueryError,
} from './select-parser';

/**
 * Chainable query builder with the subset of the supabase-js API this
 * app uses. It only builds a `QueryAst`; awaiting it hands the AST to the
 * injected `Executor` (fetch to /api/data in the browser, compiled SQL on
 * the server). Like supabase-js, database errors come back in `error`,
 * never as a rejection (unless `.throwOnError()`); features outside the
 * supported surface throw `UnsupportedQueryError` while building.
 */

export { UnsupportedQueryError };

type CountOption = 'exact' | 'planned' | 'estimated';
type RefOption = { referencedTable?: string; foreignTable?: string };

function refPath(opts?: RefOption): string[] {
  const ref = opts?.referencedTable ?? opts?.foreignTable;
  if (!ref) return [];
  return ref.split('.').map((p) => assertIdent(p, 'referenced table'));
}

/** `col` → root; `embed.col` → filter on the embedded resource. */
function splitPath(column: string): { path: string[]; column: string } {
  const parts = column.split('.');
  const last = parts.pop() as string;
  return {
    path: parts.map((p) => assertIdent(p, 'referenced table')),
    column: last,
  };
}

/** A filter value as supabase-js would send it (Dates as ISO strings). */
function toJson(value: unknown): JsonValue {
  if (value === undefined) return 'undefined';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function cloneAst(ast: QueryAst): QueryAst {
  return {
    ...ast,
    filters: [...ast.filters],
    order: [...ast.order],
    paging: [...ast.paging],
  };
}

export function toDataError(err: unknown): DataError {
  if (err && typeof err === 'object' && 'message' in err) {
    const e = err as Partial<DataError> & { message: unknown };
    return {
      message: String(e.message),
      code: typeof e.code === 'string' ? e.code : '',
      details: typeof e.details === 'string' ? e.details : null,
      hint: typeof e.hint === 'string' ? e.hint : null,
    };
  }
  return { message: String(err), code: '', details: null, hint: null };
}

/** Error thrown by `.throwOnError()`; carries the PostgREST-style fields. */
export class DataQueryError extends Error implements DataError {
  code: string;
  details: string | null;
  hint: string | null;
  constructor(e: DataError) {
    super(e.message);
    this.name = 'DataQueryError';
    this.code = e.code;
    this.details = e.details;
    this.hint = e.hint;
  }
}

export class QueryBuilder<T = any[]> implements PromiseLike<DataResponse<T>> {
  private shouldThrow = false;

  constructor(
    private readonly executor: Executor,
    private readonly ast: QueryAst
  ) {}

  /** The AST this builder would execute (for tests and debugging). */
  toAst(): QueryAst {
    return cloneAst(this.ast);
  }

  private next<R = T>(change: (ast: QueryAst) => void): QueryBuilder<R> {
    const ast = cloneAst(this.ast);
    change(ast);
    const b = new QueryBuilder<R>(this.executor, ast);
    b.shouldThrow = this.shouldThrow;
    return b;
  }

  private addFilter(path: string[], node: FilterNode): QueryBuilder<T> {
    return this.next((ast) => {
      ast.filters.push({ path, node } satisfies Filter);
    });
  }

  private cond(
    column: string,
    op: FilterOp,
    value: JsonValue,
    negate = false
  ): QueryBuilder<T> {
    const { path, column: col } = splitPath(column);
    return this.addFilter(path, {
      type: 'cond',
      column: parseColumnRef(col),
      op,
      value,
      ...(negate ? { negate } : {}),
    });
  }

  // ---------------------------------------------------------------
  // Filters
  // ---------------------------------------------------------------

  eq(column: string, value: unknown) {
    return this.cond(column, 'eq', toJson(value));
  }
  neq(column: string, value: unknown) {
    return this.cond(column, 'neq', toJson(value));
  }
  gt(column: string, value: unknown) {
    return this.cond(column, 'gt', toJson(value));
  }
  gte(column: string, value: unknown) {
    return this.cond(column, 'gte', toJson(value));
  }
  lt(column: string, value: unknown) {
    return this.cond(column, 'lt', toJson(value));
  }
  lte(column: string, value: unknown) {
    return this.cond(column, 'lte', toJson(value));
  }
  like(column: string, pattern: string) {
    return this.cond(column, 'like', pattern);
  }
  ilike(column: string, pattern: string) {
    return this.cond(column, 'ilike', pattern);
  }
  /** Any of the patterns matches (`col ILIKE p1 OR col ILIKE p2 …`). */
  ilikeAnyOf(column: string, patterns: readonly string[]) {
    return this.anyOf(column, 'ilike', patterns);
  }
  likeAnyOf(column: string, patterns: readonly string[]) {
    return this.anyOf(column, 'like', patterns);
  }
  private anyOf(column: string, op: 'like' | 'ilike', patterns: readonly string[]) {
    const { path, column: col } = splitPath(column);
    const ref = parseColumnRef(col);
    if (patterns.length === 0) {
      // Matches nothing, like PostgREST's `ilike(any).{}`.
      return this.addFilter(path, { type: 'cond', column: ref, op: 'in', value: [] });
    }
    return this.addFilter(path, {
      type: 'or',
      items: patterns.map((p) => ({ type: 'cond' as const, column: ref, op, value: p })),
    });
  }
  is(column: string, value: boolean | null) {
    return this.cond(column, 'is', value);
  }
  in(column: string, values: readonly unknown[]) {
    if (!Array.isArray(values)) {
      throw new UnsupportedQueryError('.in() takes an array of values');
    }
    return this.cond(column, 'in', values.map(toJson));
  }
  contains(column: string, value: unknown) {
    return this.cond(column, 'cs', toJson(value));
  }
  containedBy(column: string, value: unknown) {
    return this.cond(column, 'cd', toJson(value));
  }
  overlaps(column: string, value: unknown) {
    return this.cond(column, 'ov', toJson(value));
  }
  match(query: Record<string, unknown>) {
    return Object.entries(query).reduce<QueryBuilder<T>>(
      (b, [k, v]) => b.eq(k, v),
      this
    );
  }
  /** `.not('col', 'is', null)`; the value uses PostgREST syntax for strings. */
  not(column: string, operator: string, value: unknown) {
    const { op, negate } = parseOperator(operator);
    if (negate) throw new UnsupportedQueryError('.not() takes a plain operator');
    const v =
      typeof value === 'string' ? parseFilterValue(op, value) : toJson(value);
    return this.cond(column, op, v, true);
  }
  /** `.filter('payload->>id', 'eq', x)`, `.filter('id', 'in', '(a,b)')`. */
  filter(column: string, operator: string, value: unknown) {
    const { op, negate } = parseOperator(operator);
    const v =
      typeof value === 'string' ? parseFilterValue(op, value) : toJson(value);
    return this.cond(column, op, v, negate);
  }
  /** PostgREST logic string: `a.eq.1,and(b.gt.2,c.is.null)`. */
  or(filters: string, opts?: RefOption) {
    return this.addFilter(refPath(opts), parseLogic('or', filters));
  }

  // ---------------------------------------------------------------
  // Modifiers
  // ---------------------------------------------------------------

  order(
    column: string,
    opts: { ascending?: boolean; nullsFirst?: boolean } & RefOption = {}
  ) {
    if (column.includes('.')) {
      throw new UnsupportedQueryError(
        `Order by "${column}": use { referencedTable } for embedded columns`
      );
    }
    return this.next((ast) => {
      ast.order.push({
        path: refPath(opts),
        column: parseColumnRef(column),
        ascending: opts.ascending ?? true,
        ...(opts.nullsFirst !== undefined
          ? { nullsFirst: opts.nullsFirst }
          : {}),
      });
    });
  }

  private page(path: string[], limit?: number, offset?: number) {
    for (const n of [limit, offset]) {
      if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) {
        throw new UnsupportedQueryError(`Invalid limit/range: ${n}`);
      }
    }
    return this.next((ast) => {
      const key = path.join('.');
      const existing = ast.paging.find((p) => p.path.join('.') === key);
      const entry = { ...(existing ?? { path }) };
      if (limit !== undefined) entry.limit = limit;
      if (offset !== undefined) entry.offset = offset;
      ast.paging = [...ast.paging.filter((p) => p !== existing), entry];
    });
  }

  limit(count: number, opts?: RefOption) {
    return this.page(refPath(opts), count);
  }

  /** Rows `from` to `to`, inclusive, like supabase-js. */
  range(from: number, to: number, opts?: RefOption) {
    return this.page(refPath(opts), to - from + 1, from);
  }

  /** Exactly one row; otherwise error PGRST116. */
  single<R = any>(): QueryBuilder<R> {
    return this.next<R>((ast) => {
      ast.cardinality = 'one';
    });
  }

  /** Zero or one row (data null for zero); more is error PGRST116. */
  maybeSingle<R = any>(): QueryBuilder<R | null> {
    return this.next<R | null>((ast) => {
      ast.cardinality = 'maybe';
    });
  }

  /** Return rows from a mutation: `.insert(x).select('id')`. */
  select(columns = '*') {
    if (this.ast.kind === 'select' || this.ast.kind === 'rpc') {
      throw new UnsupportedQueryError('.select() was already applied');
    }
    const select = parseSelect(columns);
    return this.next((ast) => {
      ast.select = select;
    });
  }

  returns<R>(): QueryBuilder<R> {
    return this as unknown as QueryBuilder<R>;
  }

  /** Reject the promise on error instead of resolving `{ error }`. */
  throwOnError(): this {
    const b = this.next((): void => undefined) as this;
    b.shouldThrow = true;
    return b;
  }

  // ---------------------------------------------------------------
  // Execution
  // ---------------------------------------------------------------

  private async run(): Promise<DataResponse<T>> {
    let res: DataResponse;
    try {
      res = await this.executor.execute(this.toAst());
    } catch (err) {
      res = {
        data: null,
        error: toDataError(err),
        count: null,
        status: 0,
        statusText: '',
      };
    }
    if (res.error && this.shouldThrow) throw new DataQueryError(res.error);
    return res as DataResponse<T>;
  }

  then<R1 = DataResponse<T>, R2 = never>(
    onfulfilled?:
      | ((value: DataResponse<T>) => R1 | PromiseLike<R1>)
      | null,
    onrejected?: ((reason: any) => R2 | PromiseLike<R2>) | null
  ): Promise<R1 | R2> {
    return this.run().then(onfulfilled, onrejected);
  }
}

function emptyAst(kind: QueryKind, target: string): QueryAst {
  return { v: AST_VERSION, kind, target, filters: [], order: [], paging: [] };
}

function countOf(count?: CountOption): 'exact' | undefined {
  // planned/estimated need planner statistics; exact is always right.
  return count ? 'exact' : undefined;
}

function rows(values: unknown): JsonValue {
  // JSON round trip, as supabase-js sends it: drops undefined keys,
  // turns Dates into ISO strings.
  return JSON.parse(JSON.stringify(values ?? null)) as JsonValue;
}

export class TableBuilder {
  constructor(
    private readonly executor: Executor,
    private readonly table: string
  ) {}

  private start(ast: QueryAst) {
    return new QueryBuilder(this.executor, ast);
  }

  select(
    columns = '*',
    opts: { count?: CountOption; head?: boolean } = {}
  ): QueryBuilder {
    const ast = emptyAst('select', this.table);
    ast.select = parseSelect(columns);
    const count = countOf(opts.count);
    if (count) ast.count = count;
    if (opts.head) ast.head = true;
    return this.start(ast);
  }

  insert(
    values: object | object[],
    opts: { count?: CountOption; defaultToNull?: boolean } = {}
  ): QueryBuilder {
    const ast = emptyAst('insert', this.table);
    ast.payload = rows(values);
    const count = countOf(opts.count);
    if (count) ast.count = count;
    if (opts.defaultToNull === false) ast.defaultToNull = false;
    return this.start(ast);
  }

  upsert(
    values: object | object[],
    opts: {
      onConflict?: string;
      ignoreDuplicates?: boolean;
      count?: CountOption;
      defaultToNull?: boolean;
    } = {}
  ): QueryBuilder {
    const ast = emptyAst('upsert', this.table);
    ast.payload = rows(values);
    if (opts.onConflict) {
      ast.onConflict = opts.onConflict
        .split(',')
        .map((c) => assertIdent(c.trim(), 'onConflict column'));
    }
    if (opts.ignoreDuplicates) ast.ignoreDuplicates = true;
    const count = countOf(opts.count);
    if (count) ast.count = count;
    if (opts.defaultToNull === false) ast.defaultToNull = false;
    return this.start(ast);
  }

  update(values: object, opts: { count?: CountOption } = {}): QueryBuilder {
    if (Array.isArray(values)) {
      throw new UnsupportedQueryError('.update() takes one object');
    }
    const ast = emptyAst('update', this.table);
    ast.payload = rows(values);
    const count = countOf(opts.count);
    if (count) ast.count = count;
    return this.start(ast);
  }

  delete(opts: { count?: CountOption } = {}): QueryBuilder {
    const ast = emptyAst('delete', this.table);
    const count = countOf(opts.count);
    if (count) ast.count = count;
    return this.start(ast);
  }
}

/** What feature code holds: `db.from('contacts')…`, `db.rpc('fn', args)`. */
export class DataClient {
  constructor(private readonly executor: Executor) {}

  from(table: string): TableBuilder {
    return new TableBuilder(this.executor, assertIdent(table, 'table'));
  }

  rpc(
    fn: string,
    args: Record<string, unknown> = {},
    opts: { head?: boolean; count?: CountOption; get?: boolean } = {}
  ): QueryBuilder<any> {
    const ast = emptyAst('rpc', assertIdent(fn, 'function'));
    ast.payload = rows(args);
    const count = countOf(opts.count);
    if (count) ast.count = count;
    if (opts.head) ast.head = true;
    return new QueryBuilder<any>(this.executor, ast);
  }
}

export function createDataClientWith(executor: Executor): DataClient {
  return new DataClient(executor);
}
