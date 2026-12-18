import {
  FILTER_OPS,
  type Condition,
  type FilterNode,
  type FilterOp,
  type JsonValue,
  type Logic,
} from './ast';
import { parseColumnRef, UnsupportedQueryError } from './select-parser';

/**
 * Parses PostgREST logic-tree strings, as passed to `.or()`:
 *
 *   created_at.lt.2026-01-01T00:00:00Z,and(created_at.eq.X,id.lt.Y)
 *   name.ilike.*ann*,phone.ilike.*ann*
 *   status.in.(open,"needs, reply"),last_message_at.is.null
 *   assigned_agent_id.not.is.null
 *
 * Values stay strings; the compiler casts them to the column's type.
 */

/** Split at commas outside parentheses and double quotes. */
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
    if (depth < 0) throw new UnsupportedQueryError(`Unbalanced ")" in "${s}"`);
  }
  if (depth !== 0 || quoted) {
    throw new UnsupportedQueryError(`Unbalanced filter expression "${s}"`);
  }
  parts.push(s.slice(start));
  return parts;
}

function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  return v;
}

function isOp(op: string): op is FilterOp {
  return (FILTER_OPS as readonly string[]).includes(op);
}

/** Parse the value half of `op.value` (also used by `.filter()`). */
export function parseFilterValue(op: FilterOp, raw: string): JsonValue {
  switch (op) {
    case 'in': {
      if (!raw.startsWith('(') || !raw.endsWith(')')) {
        throw new UnsupportedQueryError(`"in" needs a (list): "${raw}"`);
      }
      const inner = raw.slice(1, -1);
      if (inner === '') return [];
      return splitTopLevel(inner).map((v) => unquote(v.trim()));
    }
    case 'is': {
      const v = raw.toLowerCase();
      if (v === 'null') return null;
      if (v === 'true') return true;
      if (v === 'false') return false;
      if (v === 'unknown') return 'unknown';
      throw new UnsupportedQueryError(`"is" takes null/true/false/unknown, not "${raw}"`);
    }
    default:
      return unquote(raw);
  }
}

/** `op` or `not.op` from `.filter(col, op, value)`. */
export function parseOperator(op: string): { op: FilterOp; negate: boolean } {
  const negate = op.startsWith('not.');
  const name = negate ? op.slice(4) : op;
  if (!isOp(name)) throw new UnsupportedQueryError(`Unsupported filter operator "${op}"`);
  return { op: name, negate };
}

function parseCondition(expr: string): Condition {
  // col[.not].op.value: the column ends at the first dot.
  const firstDot = expr.indexOf('.');
  if (firstDot === -1) throw new UnsupportedQueryError(`Unsupported filter "${expr}"`);
  const column = parseColumnRef(expr.slice(0, firstDot));
  let rest = expr.slice(firstDot + 1);
  let negate = false;
  if (rest.startsWith('not.')) {
    negate = true;
    rest = rest.slice(4);
  }
  const opDot = rest.indexOf('.');
  if (opDot === -1) throw new UnsupportedQueryError(`Unsupported filter "${expr}"`);
  const op = rest.slice(0, opDot);
  if (!isOp(op)) throw new UnsupportedQueryError(`Unsupported filter operator "${op}" in "${expr}"`);
  const value = parseFilterValue(op, rest.slice(opDot + 1));
  return { type: 'cond', column, op, value, ...(negate ? { negate } : {}) };
}

function parseNode(expr: string): FilterNode {
  const m = /^(not\.)?(and|or)\(([\s\S]*)\)$/.exec(expr);
  if (m) {
    return parseLogic(m[2] as 'and' | 'or', m[3], Boolean(m[1]));
  }
  return parseCondition(expr);
}

/** `a.eq.1,b.eq.2` joined by `type`. */
export function parseLogic(type: 'and' | 'or', body: string, negate = false): Logic {
  const trimmed = body.trim();
  if (!trimmed) throw new UnsupportedQueryError(`Empty ${type}() filter`);
  return {
    type,
    items: splitTopLevel(trimmed).map((p) => parseNode(p.trim())),
    ...(negate ? { negate } : {}),
  };
}
