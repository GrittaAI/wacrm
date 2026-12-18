import type {
  ColumnRef,
  Condition,
  FilterNode,
  JsonValue,
  Order,
  Paging,
  QueryAst,
  SelectItem,
} from '@/lib/data/ast';
import { QueryError } from './errors';
import type { ColumnInfo, DbSchema, FunctionInfo, TableInfo } from './schema';

/**
 * AST + schema → one SQL statement with named parameters (`:p1`, …).
 *
 * Every statement returns at most one row `{ data, count }`: `data` is
 * the JSON text of the result (an array, an object or a scalar, built
 * in Postgres with json_agg / row_to_json the way PostgREST does it),
 * `count` the exact row count when asked for. Mutations without
 * `.select()` and without a count return no row at all.
 *
 * Safety: every identifier is looked up in the schema and quoted; type
 * names come from pg_catalog (or a fixed list of casts); every value is
 * a bound parameter, cast explicitly to the column's type. The only
 * text taken from the request is identifiers that passed
 * `[A-Za-z_][A-Za-z0-9_]*`, so nothing in the SQL can contain a stray
 * `:name` for the Data API to misread.
 */

export interface CompileOptions {
  /**
   * Refuse tables/functions the `authenticated` role has no grant on
   * (the browser path). System callers can reach everything.
   */
  exposedOnly: boolean;
  /** Cap on rows returned by a read (PostgREST max-rows). */
  maxRows: number;
}

export interface CompiledQuery {
  sql: string;
  params: Record<string, string | null>;
  /** false: the statement returns no row (minimal mutation). */
  returnsRow: boolean;
  /** The result is a list (cardinality checks apply). */
  isList: boolean;
  isMutation: boolean;
  /** Root offset, for PostgREST's "range not satisfiable" check. */
  offset: number;
}

type Rel = {
  /** Join condition, given the parent and child SQL aliases. */
  join: (parent: string, child: string) => string;
  toOne: boolean;
};

interface EmbedNode {
  key: string;
  inner: boolean;
  table: TableInfo;
  rel: Rel;
  select: SelectItem[];
  children: EmbedNode[];
  filters: FilterNode[];
  order: Order[];
  paging?: Paging;
}

interface RootNode {
  table: TableInfo;
  select: SelectItem[];
  children: EmbedNode[];
  filters: FilterNode[];
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function tableRef(t: TableInfo): string {
  return `"public".${quoteIdent(t.name)}`;
}

const ROOT = quoteIdent('_dq_t0');

function textOf(v: JsonValue): string | null {
  if (v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

class Compiler {
  readonly params: Record<string, string | null> = {};
  private n = 0;
  private aliasN = 1;

  constructor(
    private readonly schema: DbSchema,
    private readonly opts: CompileOptions
  ) {}

  param(value: string | null): string {
    const name = `p${++this.n}`;
    this.params[name] = value;
    return `:${name}`;
  }

  alias(prefix = 't'): string {
    return quoteIdent(`_dq_${prefix}${this.aliasN++}`);
  }

  // -------------------------------------------------------------
  // Schema lookups
  // -------------------------------------------------------------

  table(
    name: string,
    need: 'select' | 'insert' | 'update' | 'delete'
  ): TableInfo {
    const t = this.schema.tables.get(name);
    if (!t) {
      throw new QueryError(
        `Could not find the table 'public.${name}' in the schema cache`,
        'PGRST205',
        404
      );
    }
    if (this.opts.exposedOnly && !t.grants[need]) {
      throw new QueryError(`permission denied for table ${name}`, '42501', 403);
    }
    return t;
  }

  column(t: TableInfo, name: string): ColumnInfo {
    const c = t.columns.get(name);
    if (!c) {
      throw new QueryError(
        `column ${t.name}.${name} does not exist`,
        '42703',
        400
      );
    }
    return c;
  }

  /** `alias."col"`, plus any JSON path; returns the SQL and its type. */
  columnExpr(
    t: TableInfo,
    alias: string,
    ref: ColumnRef
  ): { sql: string; col: ColumnInfo; type: string; jsonText: boolean } {
    const col = this.column(t, ref.name);
    let sql = `${alias}.${quoteIdent(col.name)}`;
    if (!ref.json?.length) return { sql, col, type: col.type, jsonText: false };
    if (col.type !== 'json' && col.type !== 'jsonb') {
      throw new QueryError(
        `column ${t.name}.${col.name} is not json`,
        '42883',
        400
      );
    }
    for (const step of ref.json) {
      sql += ` ${step.arrow} CAST(${this.param(step.key)} AS text)`;
    }
    const last = ref.json[ref.json.length - 1].arrow;
    return {
      sql: `(${sql})`,
      col,
      type: last === '->>' ? 'text' : col.type,
      jsonText: last === '->>',
    };
  }

  // -------------------------------------------------------------
  // Relationships
  // -------------------------------------------------------------

  relationship(parent: TableInfo, target: TableInfo, hint?: string): Rel {
    type Cand = Rel & { name: string; cols: string[] };
    const cands: Cand[] = [];
    for (const fk of this.schema.foreignKeys) {
      if (fk.table === parent.name && fk.refTable === target.name) {
        // many-to-one: parent.fk → target.key
        cands.push({
          name: fk.name,
          cols: fk.columns,
          toOne: true,
          join: (p, c) =>
            fk.columns
              .map(
                (col, i) =>
                  `${c}.${quoteIdent(fk.refColumns[i])} = ${p}.${quoteIdent(col)}`
              )
              .join(' AND '),
        });
      }
      if (fk.refTable === parent.name && fk.table === target.name) {
        // one-to-many (one-to-one when the FK columns are unique).
        cands.push({
          name: fk.name,
          cols: fk.columns,
          toOne: target.uniques.some((u) => sameSet(u, fk.columns)),
          join: (p, c) =>
            fk.columns
              .map(
                (col, i) =>
                  `${c}.${quoteIdent(col)} = ${p}.${quoteIdent(fk.refColumns[i])}`
              )
              .join(' AND '),
        });
      }
    }
    const matched = hint
      ? cands.filter(
          (c) => c.name === hint || (c.cols.length === 1 && c.cols[0] === hint)
        )
      : cands;
    if (matched.length === 0) {
      throw new QueryError(
        `Could not find a relationship between '${parent.name}' and '${target.name}' in the schema cache`,
        'PGRST200',
        400
      );
    }
    if (matched.length > 1) {
      throw new QueryError(
        `Could not embed because more than one relationship was found for '${parent.name}' and '${target.name}'`,
        'PGRST201',
        300,
        matched.map((m) => m.name).join(', '),
        `Try changing '${target.name}' to one of: ${matched
          .map((m) => `'${target.name}!${m.name}'`)
          .join(', ')}`
      );
    }
    return matched[0];
  }

  /** Build the embed tree under `table` from select items. */
  embeds(table: TableInfo, items: SelectItem[]): EmbedNode[] {
    const out: EmbedNode[] = [];
    for (const item of items) {
      if (item.type !== 'embed') continue;
      const target = this.table(item.relation, 'select');
      const node: EmbedNode = {
        key: item.alias ?? item.relation,
        inner: item.inner,
        table: target,
        rel: this.relationship(table, target, item.hint),
        select: item.select,
        children: [],
        filters: [],
        order: [],
      };
      node.children = this.embeds(target, item.select);
      out.push(node);
    }
    return out;
  }

  findEmbed(root: { children: EmbedNode[] }, path: string[]): EmbedNode {
    let node: { children: EmbedNode[] } = root;
    let found: EmbedNode | undefined;
    for (const seg of path) {
      found = node.children.find((c) => c.key === seg);
      if (!found) {
        throw new QueryError(
          `'${seg}' is not an embedded resource in this request`,
          'PGRST108',
          400
        );
      }
      node = found;
    }
    return found as EmbedNode;
  }

  // -------------------------------------------------------------
  // Filters
  // -------------------------------------------------------------

  /** A value cast to `type`; JS arrays become Postgres arrays. */
  valueExpr(col: ColumnInfo | null, type: string, v: JsonValue): string {
    if (Array.isArray(v) && col?.category === 'A' && col.elemType) {
      return this.arrayExpr(col.elemType, v);
    }
    return `CAST(${this.param(textOf(v))} AS ${type})`;
  }

  arrayExpr(elemType: string, values: JsonValue[]): string {
    const x = this.alias('x');
    return `ARRAY(SELECT CAST(${x}."v" AS ${elemType}) FROM json_array_elements_text(CAST(${this.param(
      JSON.stringify(values)
    )} AS json)) AS ${x}("v"))`;
  }

  condition(t: TableInfo, alias: string, c: Condition): string {
    const { sql: expr, col, type, jsonText } = this.columnExpr(t, alias, c.column);
    const cmp: Record<string, string> = {
      eq: '=',
      neq: '<>',
      gt: '>',
      gte: '>=',
      lt: '<',
      lte: '<=',
    };
    let out: string;
    switch (c.op) {
      case 'eq':
      case 'neq':
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        out = `${expr} ${cmp[c.op]} ${this.valueExpr(jsonText ? null : col, type, c.value)}`;
        break;
      case 'like':
      case 'ilike': {
        if (typeof c.value !== 'string') {
          throw new QueryError(`${c.op} needs a string pattern`, 'PGRST100', 400);
        }
        const text = col.category === 'S' || jsonText ? expr : `CAST(${expr} AS text)`;
        out = `${text} ${c.op === 'like' ? 'LIKE' : 'ILIKE'} CAST(${this.param(
          c.value.replace(/\*/g, '%')
        )} AS text)`;
        break;
      }
      case 'is': {
        const v = c.value;
        const what =
          v === null ? 'NULL' : v === true ? 'TRUE' : v === false ? 'FALSE' : 'UNKNOWN';
        out = `${expr} IS ${what}`;
        break;
      }
      case 'in': {
        if (!Array.isArray(c.value)) {
          throw new QueryError('"in" needs a list', 'PGRST100', 400);
        }
        out = `${expr} = ANY (${this.arrayExpr(type, c.value)})`;
        break;
      }
      case 'cs':
      case 'cd':
      case 'ov': {
        const sym = c.op === 'cs' ? '@>' : c.op === 'cd' ? '<@' : '&&';
        if (type === 'json' || type === 'jsonb') {
          if (c.op === 'ov') {
            throw new QueryError('overlaps is not supported on json', 'PGRST100', 400);
          }
          const v = typeof c.value === 'string' ? c.value : JSON.stringify(c.value);
          out = `CAST(${expr} AS jsonb) ${sym} CAST(${this.param(v)} AS jsonb)`;
        } else if (Array.isArray(c.value) && col.category === 'A' && col.elemType) {
          out = `${expr} ${sym} ${this.arrayExpr(col.elemType, c.value)}`;
        } else {
          out = `${expr} ${sym} CAST(${this.param(textOf(c.value))} AS ${type})`;
        }
        break;
      }
      default:
        throw new QueryError(`Unsupported operator ${String(c.op)}`, 'PGRST100', 400);
    }
    return c.negate ? `NOT (${out})` : out;
  }

  filterNode(t: TableInfo, alias: string, node: FilterNode): string {
    if (node.type === 'cond') return this.condition(t, alias, node);
    const parts = node.items.map((i) => this.filterNode(t, alias, i));
    const joined = `(${parts.join(node.type === 'and' ? ' AND ' : ' OR ')})`;
    return node.negate ? `NOT ${joined}` : joined;
  }

  /** Filters plus EXISTS for each !inner child. */
  where(
    t: TableInfo,
    alias: string,
    filters: FilterNode[],
    children: EmbedNode[]
  ): string[] {
    const conds = filters.map((f) => this.filterNode(t, alias, f));
    for (const child of children) {
      if (!child.inner) continue;
      const ca = this.alias();
      const inner = [
        child.rel.join(alias, ca),
        ...this.where(child.table, ca, child.filters, child.children),
      ];
      conds.push(
        `EXISTS (SELECT 1 FROM ${tableRef(child.table)} AS ${ca} WHERE ${inner.join(' AND ')})`
      );
    }
    return conds;
  }

  orderBy(t: TableInfo, alias: string, order: Order[]): string {
    if (order.length === 0) return '';
    const terms = order.map((o) => {
      const { sql } = this.columnExpr(t, alias, o.column);
      const dir = o.ascending ? 'ASC' : 'DESC';
      const nulls =
        o.nullsFirst === undefined ? '' : o.nullsFirst ? ' NULLS FIRST' : ' NULLS LAST';
      return `${sql} ${dir}${nulls}`;
    });
    return ` ORDER BY ${terms.join(', ')}`;
  }

  limitOffset(limit?: number, offset?: number): string {
    let s = '';
    if (limit !== undefined) s += ` LIMIT CAST(${this.param(String(limit))} AS bigint)`;
    if (offset) s += ` OFFSET CAST(${this.param(String(offset))} AS bigint)`;
    return s;
  }

  // -------------------------------------------------------------
  // Select lists
  // -------------------------------------------------------------

  selectList(
    t: TableInfo,
    alias: string,
    items: SelectItem[],
    children: EmbedNode[]
  ): string {
    const out: string[] = [];
    let embedIdx = 0;
    for (const item of items) {
      if (item.type === 'star') {
        out.push(`${alias}.*`);
      } else if (item.type === 'column') {
        const { sql } = this.columnExpr(t, alias, item.column);
        const expr = item.cast ? `CAST(${sql} AS ${item.cast})` : sql;
        const name =
          item.alias ??
          (item.column.json?.length
            ? item.column.json[item.column.json.length - 1].key
            : item.column.name);
        out.push(`${expr} AS ${quoteIdent(name)}`);
      } else {
        const child = children[embedIdx++];
        out.push(`${this.embedExpr(alias, child)} AS ${quoteIdent(child.key)}`);
      }
    }
    return out.join(', ');
  }

  embedExpr(parentAlias: string, node: EmbedNode): string {
    const ca = this.alias();
    const conds = [
      node.rel.join(parentAlias, ca),
      ...this.where(node.table, ca, node.filters, node.children),
    ];
    const inner =
      `SELECT ${this.selectList(node.table, ca, node.select, node.children)} ` +
      `FROM ${tableRef(node.table)} AS ${ca} WHERE ${conds.join(' AND ')}` +
      this.orderBy(node.table, ca, node.order) +
      this.limitOffset(node.paging?.limit, node.paging?.offset);
    const j = this.alias('j');
    return node.rel.toOne
      ? `(SELECT row_to_json(${j}) FROM (${inner}) AS ${j})`
      : `(SELECT coalesce(json_agg(${j}), '[]'::json) FROM (${inner}) AS ${j})`;
  }

  // -------------------------------------------------------------
  // Shared: attach filters/order/paging to the embed tree
  // -------------------------------------------------------------

  tree(ast: QueryAst, table: TableInfo): RootNode {
    const select = ast.select ?? [];
    const root: RootNode = {
      table,
      select,
      children: this.embeds(table, select),
      filters: [],
    };
    for (const f of ast.filters) {
      if (f.path.length === 0) root.filters.push(f.node);
      else this.findEmbed(root, f.path).filters.push(f.node);
    }
    for (const o of ast.order) {
      if (o.path.length > 0) this.findEmbed(root, o.path).order.push(o);
    }
    for (const p of ast.paging) {
      if (p.path.length > 0) this.findEmbed(root, p.path).paging = p;
    }
    return root;
  }

  rootPaging(ast: QueryAst): Paging | undefined {
    return ast.paging.find((p) => p.path.length === 0);
  }

  // -------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------

  selectStatement(ast: QueryAst): CompiledQuery {
    const table = this.table(ast.target, 'select');
    const root = this.tree(ast, table);
    const conds = this.where(table, ROOT, root.filters, root.children);
    const whereSql = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
    const from = `FROM ${tableRef(table)} AS ${ROOT}${whereSql}`;
    const paging = this.rootPaging(ast);
    const offset = paging?.offset ?? 0;

    if (ast.head) {
      return {
        sql: ast.count
          ? `SELECT NULL::text AS data, count(*) AS count ${from}`
          : 'SELECT NULL::text AS data, NULL::bigint AS count',
        params: this.params,
        returnsRow: true,
        isList: false,
        isMutation: false,
        offset,
      };
    }

    const limit = Math.min(paging?.limit ?? this.opts.maxRows, this.opts.maxRows);
    const rootOrder = ast.order.filter((o) => o.path.length === 0);
    const main =
      `SELECT ${this.selectList(table, ROOT, root.select, root.children)} ${from}` +
      this.orderBy(table, ROOT, rootOrder) +
      this.limitOffset(limit, offset);
    const count = ast.count ? `(SELECT count(*) ${from})` : 'NULL::bigint';
    const r = quoteIdent('_dq_r');
    return {
      sql: `SELECT coalesce(json_agg(${r}), '[]'::json)::text AS data, ${count} AS count FROM (${main}) AS ${r}`,
      params: this.params,
      returnsRow: true,
      isList: true,
      isMutation: false,
      offset,
    };
  }

  /** Union of keys over the payload rows, each checked against the table. */
  payloadColumns(t: TableInfo, rows: Record<string, JsonValue>[]): string[] {
    const cols: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      for (const k of Object.keys(row)) {
        if (seen.has(k)) continue;
        if (!t.columns.has(k)) {
          throw new QueryError(
            `Could not find the '${k}' column of '${t.name}' in the schema cache`,
            'PGRST204',
            400
          );
        }
        seen.add(k);
        cols.push(k);
      }
    }
    return cols;
  }

  payloadRows(ast: QueryAst): Record<string, JsonValue>[] {
    const p = ast.payload;
    const list = Array.isArray(p) ? p : [p];
    for (const row of list) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new QueryError('Payload rows must be objects', 'PGRST102', 400);
      }
    }
    return list as Record<string, JsonValue>[];
  }

  insertSql(ast: QueryAst, t: TableInfo): string {
    const rows = this.payloadRows(ast);
    const cols = this.payloadColumns(t, rows);
    const target = `${tableRef(t)} AS ${ROOT}`;
    const typeRef = `NULL::${tableRef(t)}`;
    let sql: string;
    if (cols.length === 0) {
      if (rows.length !== 1) {
        throw new QueryError('Rows without columns can only be inserted one at a time', 'PGRST102', 400);
      }
      sql = `INSERT INTO ${target} DEFAULT VALUES`;
    } else if (ast.defaultToNull === false) {
      // Missing keys take the column DEFAULT, per row.
      const values = rows.map((row) => {
        const rec = `json_populate_record(${typeRef}, CAST(${this.param(JSON.stringify(row))} AS json))`;
        return `(${cols
          .map((c) => (c in row ? `(${rec}).${quoteIdent(c)}` : 'DEFAULT'))
          .join(', ')})`;
      });
      sql = `INSERT INTO ${target} (${cols.map(quoteIdent).join(', ')}) VALUES ${values.join(', ')}`;
    } else {
      const quoted = cols.map(quoteIdent).join(', ');
      sql =
        `INSERT INTO ${target} (${quoted}) SELECT ${quoted} FROM ` +
        `json_populate_recordset(${typeRef}, CAST(${this.param(JSON.stringify(rows))} AS json))`;
    }

    if (ast.kind === 'upsert') {
      const conflict = ast.onConflict ?? t.primaryKey;
      if (conflict.length === 0) {
        throw new QueryError(`Table ${t.name} has no primary key; pass onConflict`, 'PGRST100', 400);
      }
      conflict.forEach((c) => this.column(t, c));
      const target = `(${conflict.map(quoteIdent).join(', ')})`;
      if (ast.ignoreDuplicates || cols.length === 0) {
        sql += ` ON CONFLICT ${target} DO NOTHING`;
      } else {
        sql += ` ON CONFLICT ${target} DO UPDATE SET ${cols
          .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
          .join(', ')}`;
      }
    }
    return sql;
  }

  updateSql(ast: QueryAst, t: TableInfo, conds: string[]): string {
    const p = ast.payload;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw new QueryError('update() takes one object', 'PGRST102', 400);
    }
    const cols = this.payloadColumns(t, [p]);
    if (cols.length === 0) {
      throw new QueryError('update() needs at least one column', 'PGRST102', 400);
    }
    const src = quoteIdent('_dq_src');
    const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
    return (
      `UPDATE ${tableRef(t)} AS ${ROOT} SET ${cols
        .map((c) => `${quoteIdent(c)} = ${src}.${quoteIdent(c)}`)
        .join(', ')} ` +
      `FROM json_populate_record(NULL::${tableRef(t)}, CAST(${this.param(
        JSON.stringify(p)
      )} AS json)) AS ${src}${where}`
    );
  }

  mutationStatement(ast: QueryAst): CompiledQuery {
    const need =
      ast.kind === 'insert' || ast.kind === 'upsert'
        ? 'insert'
        : (ast.kind as 'update' | 'delete');
    const t = this.table(ast.target, need);
    if (ast.kind === 'upsert' && !ast.ignoreDuplicates) this.table(ast.target, 'update');
    if (ast.select) this.table(ast.target, 'select');
    if (this.rootPaging(ast)) {
      throw new QueryError('limit/range on a mutation is not supported', 'PGRST100', 400);
    }

    const root = this.tree(ast, t);
    let sql: string;
    if (ast.kind === 'insert' || ast.kind === 'upsert') {
      if (root.filters.length) {
        throw new QueryError('Filters on insert are not supported', 'PGRST100', 400);
      }
      sql = this.insertSql(ast, t);
    } else {
      const conds = root.filters.map((f) => this.filterNode(t, ROOT, f));
      if (ast.kind === 'update') sql = this.updateSql(ast, t, conds);
      else {
        const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
        sql = `DELETE FROM ${tableRef(t)} AS ${ROOT}${where}`;
      }
    }

    if (!ast.select && !ast.count) {
      return {
        sql,
        params: this.params,
        returnsRow: false,
        isList: false,
        isMutation: true,
        offset: 0,
      };
    }

    const m = quoteIdent('_dq_m');
    const r = quoteIdent('_dq_r');
    let data = 'NULL::text';
    if (ast.select) {
      const conds = this.where(t, ROOT, [], root.children);
      const whereSql = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
      const rootOrder = ast.order.filter((o) => o.path.length === 0);
      const rows =
        `SELECT ${this.selectList(t, ROOT, root.select, root.children)} FROM ${m} AS ${ROOT}${whereSql}` +
        this.orderBy(t, ROOT, rootOrder);
      data = `(SELECT coalesce(json_agg(${r}), '[]'::json)::text FROM (${rows}) AS ${r})`;
    }
    const count = ast.count ? `(SELECT count(*) FROM ${m})` : 'NULL::bigint';
    return {
      sql: `WITH ${m} AS (${sql} RETURNING ${ROOT}.*) SELECT ${data} AS data, ${count} AS count`,
      params: this.params,
      returnsRow: true,
      isList: Boolean(ast.select),
      isMutation: true,
      offset: 0,
    };
  }

  pickFunction(name: string, args: Record<string, JsonValue>): FunctionInfo {
    const keys = Object.keys(args);
    const overloads = this.schema.functions.get(name) ?? [];
    const fits = overloads.filter(
      (f) =>
        keys.every((k) => f.args.some((a) => a.name === k)) &&
        f.args.every((a) => a.hasDefault || keys.includes(a.name))
    );
    if (fits.length === 0) {
      throw new QueryError(
        `Could not find the function public.${name}(${keys.sort().join(', ')}) in the schema cache`,
        'PGRST202',
        404
      );
    }
    if (fits.length > 1) {
      throw new QueryError(
        `Could not choose the best candidate function between overloads of public.${name}`,
        'PGRST203',
        300
      );
    }
    const fn = fits[0];
    if (this.opts.exposedOnly && !fn.execute) {
      throw new QueryError(`permission denied for function ${name}`, '42501', 403);
    }
    return fn;
  }

  rpcStatement(ast: QueryAst): CompiledQuery {
    const p = ast.payload ?? {};
    if (typeof p !== 'object' || p === null || Array.isArray(p)) {
      throw new QueryError('rpc() arguments must be an object', 'PGRST102', 400);
    }
    if (ast.filters.length || ast.order.length || ast.select) {
      throw new QueryError(
        'Filters, order and select on rpc() results are not supported',
        'PGRST100',
        400
      );
    }
    const fn = this.pickFunction(ast.target, p);
    const used = fn.args.filter((a) => a.name in p);
    const a = quoteIdent('_dq_a');
    const call = `"public".${quoteIdent(fn.name)}(${used
      .map((arg) => `${quoteIdent(arg.name)} => ${a}.${quoteIdent(arg.name)}`)
      .join(', ')})`;
    // json_to_record turns the JSON args into typed values, as PostgREST does.
    const argsFrom = used.length
      ? `json_to_record(CAST(${this.param(JSON.stringify(p))} AS json)) AS ${a}(${used
          .map((arg) => `${quoteIdent(arg.name)} ${arg.type}`)
          .join(', ')})`
      : '';
    const fromArgs = argsFrom ? ` FROM ${argsFrom}` : '';
    const base = { params: this.params, isMutation: false, offset: 0 };

    if (!fn.returnsSet) {
      if (fn.returnKind === 'void') {
        return {
          ...base,
          sql: `SELECT NULL::text AS data, NULL::bigint AS count FROM (SELECT ${call}::text AS ${quoteIdent('_dq_v')}${fromArgs}) AS ${quoteIdent('_dq_s')}`,
          returnsRow: true,
          isList: false,
        };
      }
      if (fn.returnKind === 'scalar') {
        return {
          ...base,
          sql: `SELECT to_json(${call})::text AS data, NULL::bigint AS count${fromArgs}`,
          returnsRow: true,
          isList: false,
        };
      }
      const f = quoteIdent('_dq_f');
      const from = argsFrom ? `${argsFrom} CROSS JOIN LATERAL ${call} AS ${f}` : `${call} AS ${f}`;
      return {
        ...base,
        sql: `SELECT row_to_json(${f})::text AS data, NULL::bigint AS count FROM ${from}`,
        returnsRow: true,
        isList: false,
      };
    }

    const f = quoteIdent('_dq_f');
    const v = quoteIdent('_dq_v');
    const s = quoteIdent('_dq_set');
    const r = quoteIdent('_dq_r');
    const fnAlias = fn.returnKind === 'scalar' ? `${f}(${v})` : f;
    const from = argsFrom
      ? `${argsFrom} CROSS JOIN LATERAL ${call} AS ${fnAlias}`
      : `${call} AS ${fnAlias}`;
    const paging = this.rootPaging(ast);
    const limit = Math.min(paging?.limit ?? this.opts.maxRows, this.opts.maxRows);
    const agg = fn.returnKind === 'scalar' ? `json_agg(${r}.${v})` : `json_agg(${r})`;
    const data = ast.head
      ? 'NULL::text'
      : `(SELECT coalesce(${agg}, '[]'::json)::text FROM (SELECT * FROM ${s}${this.limitOffset(
          limit,
          paging?.offset
        )}) AS ${r})`;
    const count = ast.count ? `(SELECT count(*) FROM ${s})` : 'NULL::bigint';
    return {
      ...base,
      offset: paging?.offset ?? 0,
      sql: `WITH ${s} AS (SELECT ${f}.* FROM ${from}) SELECT ${data} AS data, ${count} AS count`,
      returnsRow: true,
      isList: !ast.head,
    };
  }
}

export function compile(
  ast: QueryAst,
  schema: DbSchema,
  opts: CompileOptions
): CompiledQuery {
  const c = new Compiler(schema, opts);
  switch (ast.kind) {
    case 'select':
      return c.selectStatement(ast);
    case 'insert':
    case 'upsert':
    case 'update':
    case 'delete':
      return c.mutationStatement(ast);
    case 'rpc':
      return c.rpcStatement(ast);
    default:
      throw new QueryError(`Unsupported query kind`, 'PGRST100', 400);
  }
}
