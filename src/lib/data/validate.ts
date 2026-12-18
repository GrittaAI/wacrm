import {
  AST_VERSION,
  FILTER_OPS,
  type ColumnRef,
  type FilterNode,
  type JsonValue,
  type QueryAst,
  type SelectItem,
} from './ast';
import { ALLOWED_CASTS, IDENT_RE, RESERVED_PREFIX } from './select-parser';

/**
 * Structural check of an AST that arrived over the network. It proves
 * the shape (and that every name is a plain identifier); whether those
 * names exist and may be used is the compiler's job, against the live
 * schema. Returns the AST or throws `InvalidAstError`.
 */

export class InvalidAstError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAstError';
  }
}

const KINDS = ['select', 'insert', 'update', 'upsert', 'delete', 'rpc'];
const MAX_DEPTH = 8;
const MAX_ITEMS = 500;
const JSON_KEY_RE = /^[A-Za-z0-9_$]+$/;

function fail(msg: string): never {
  throw new InvalidAstError(msg);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function only(o: Record<string, unknown>, keys: string[], what: string) {
  for (const k of Object.keys(o)) {
    if (!keys.includes(k)) fail(`Unexpected key "${k}" in ${what}`);
  }
}

function ident(v: unknown, what: string): string {
  if (typeof v !== 'string' || !IDENT_RE.test(v)) fail(`Invalid ${what}`);
  if (v.toLowerCase().startsWith(RESERVED_PREFIX)) fail(`Reserved ${what}`);
  return v;
}

function path(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_DEPTH) fail('Invalid path');
  return v.map((p) => ident(p, 'path segment'));
}

function bool(v: unknown, what: string) {
  if (v !== undefined && typeof v !== 'boolean') fail(`Invalid ${what}`);
}

function column(v: unknown): ColumnRef {
  if (!isObj(v)) fail('Invalid column');
  only(v, ['name', 'json'], 'column');
  ident(v.name, 'column');
  if (v.json !== undefined) {
    if (!Array.isArray(v.json) || v.json.length > MAX_DEPTH) fail('Invalid JSON path');
    for (const step of v.json) {
      if (!isObj(step)) fail('Invalid JSON path');
      only(step, ['arrow', 'key'], 'JSON path');
      if (step.arrow !== '->' && step.arrow !== '->>') fail('Invalid JSON arrow');
      if (typeof step.key !== 'string' || !JSON_KEY_RE.test(step.key)) {
        fail('Invalid JSON key');
      }
    }
  }
  return v as unknown as ColumnRef;
}

function json(v: unknown, depth = 0): JsonValue {
  if (depth > 32) fail('Value nested too deeply');
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail('Invalid number');
    return v;
  }
  if (Array.isArray(v)) {
    v.forEach((x) => json(x, depth + 1));
    return v as JsonValue;
  }
  if (isObj(v)) {
    Object.values(v).forEach((x) => json(x, depth + 1));
    return v as JsonValue;
  }
  fail('Invalid value');
}

function selectItems(v: unknown, depth: number): SelectItem[] {
  if (depth > MAX_DEPTH) fail('Select nested too deeply');
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_ITEMS) {
    fail('Invalid select');
  }
  for (const item of v) {
    if (!isObj(item)) fail('Invalid select item');
    switch (item.type) {
      case 'star':
        only(item, ['type'], 'select item');
        break;
      case 'column':
        only(item, ['type', 'column', 'alias', 'cast'], 'select item');
        column(item.column);
        if (item.alias !== undefined) ident(item.alias, 'alias');
        if (
          item.cast !== undefined &&
          (typeof item.cast !== 'string' || !ALLOWED_CASTS.has(item.cast))
        ) {
          fail('Invalid cast');
        }
        break;
      case 'embed':
        only(
          item,
          ['type', 'relation', 'alias', 'hint', 'inner', 'select'],
          'embed'
        );
        ident(item.relation, 'embedded table');
        if (item.alias !== undefined) ident(item.alias, 'alias');
        if (item.hint !== undefined) ident(item.hint, 'embed hint');
        if (typeof item.inner !== 'boolean') fail('Invalid embed');
        selectItems(item.select, depth + 1);
        break;
      default:
        fail('Invalid select item');
    }
  }
  return v as SelectItem[];
}

function filterNode(v: unknown, depth: number): FilterNode {
  if (depth > MAX_DEPTH) fail('Filter nested too deeply');
  if (!isObj(v)) fail('Invalid filter');
  bool(v.negate, 'negate');
  if (v.type === 'cond') {
    only(v, ['type', 'column', 'op', 'value', 'negate'], 'condition');
    column(v.column);
    if (!(FILTER_OPS as readonly unknown[]).includes(v.op)) fail('Invalid operator');
    if (!('value' in v)) fail('Missing filter value');
    json(v.value);
    if (v.op === 'in' && !Array.isArray(v.value)) fail('"in" needs an array');
    if (
      v.op === 'is' &&
      !(v.value === null || typeof v.value === 'boolean' || v.value === 'unknown')
    ) {
      fail('Invalid "is" value');
    }
  } else if (v.type === 'and' || v.type === 'or') {
    only(v, ['type', 'items', 'negate'], 'logic filter');
    if (!Array.isArray(v.items) || v.items.length === 0 || v.items.length > MAX_ITEMS) {
      fail('Invalid logic filter');
    }
    v.items.forEach((i) => filterNode(i, depth + 1));
  } else {
    fail('Invalid filter');
  }
  return v as unknown as FilterNode;
}

function nonNegInt(v: unknown, what: string) {
  if (v !== undefined && (!Number.isSafeInteger(v) || (v as number) < 0)) {
    fail(`Invalid ${what}`);
  }
}

export function validateAst(input: unknown): QueryAst {
  if (!isObj(input)) fail('Body must be a query object');
  only(
    input,
    [
      'v',
      'kind',
      'target',
      'select',
      'filters',
      'order',
      'paging',
      'count',
      'head',
      'cardinality',
      'payload',
      'onConflict',
      'ignoreDuplicates',
      'defaultToNull',
    ],
    'query'
  );
  if (input.v !== AST_VERSION) fail('Unsupported query version');
  if (!KINDS.includes(input.kind as string)) fail('Invalid query kind');
  ident(input.target, 'target');
  if (input.select !== undefined) selectItems(input.select, 0);
  if (input.kind === 'select' && input.select === undefined) fail('Missing select');

  if (!Array.isArray(input.filters) || input.filters.length > MAX_ITEMS) {
    fail('Invalid filters');
  }
  for (const f of input.filters) {
    if (!isObj(f)) fail('Invalid filter');
    only(f, ['path', 'node'], 'filter');
    path(f.path);
    filterNode(f.node, 0);
  }
  if (!Array.isArray(input.order) || input.order.length > 32) fail('Invalid order');
  for (const o of input.order) {
    if (!isObj(o)) fail('Invalid order');
    only(o, ['path', 'column', 'ascending', 'nullsFirst'], 'order');
    path(o.path);
    column(o.column);
    if (typeof o.ascending !== 'boolean') fail('Invalid order');
    bool(o.nullsFirst, 'nullsFirst');
  }
  if (!Array.isArray(input.paging) || input.paging.length > 32) fail('Invalid paging');
  for (const p of input.paging) {
    if (!isObj(p)) fail('Invalid paging');
    only(p, ['path', 'limit', 'offset'], 'paging');
    path(p.path);
    nonNegInt(p.limit, 'limit');
    nonNegInt(p.offset, 'offset');
  }
  if (input.count !== undefined && input.count !== 'exact') fail('Invalid count');
  bool(input.head, 'head');
  bool(input.ignoreDuplicates, 'ignoreDuplicates');
  bool(input.defaultToNull, 'defaultToNull');
  if (
    input.cardinality !== undefined &&
    input.cardinality !== 'one' &&
    input.cardinality !== 'maybe'
  ) {
    fail('Invalid cardinality');
  }
  if (input.payload !== undefined) json(input.payload);
  if (input.onConflict !== undefined) {
    if (!Array.isArray(input.onConflict) || input.onConflict.length === 0) {
      fail('Invalid onConflict');
    }
    input.onConflict.forEach((c) => ident(c, 'onConflict column'));
  }
  return input as unknown as QueryAst;
}
