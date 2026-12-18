import type { ColumnRef, SelectItem } from './ast';

/**
 * Parses a PostgREST select string into `SelectItem`s:
 *
 *   *                          every column
 *   id, name                   columns
 *   label:name                 renamed column
 *   created_at::text           cast (to a small set of types)
 *   payload->>key              JSON path
 *   contact:contacts(id, name) embedded resource (FK either direction)
 *   conversations!inner(...)   inner embed (parent rows need a match)
 *   profiles!deals_assigned_to_fkey(*)  disambiguate by FK name/column
 *
 * Anything else (spread `...`, aggregates, quoted names) throws.
 */

export class UnsupportedQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedQueryError';
  }
}

export const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Casts accepted in select strings (`col::text`). */
export const ALLOWED_CASTS = new Set([
  'text',
  'int',
  'int4',
  'int8',
  'integer',
  'bigint',
  'numeric',
  'float',
  'float8',
  'boolean',
  'bool',
  'json',
  'jsonb',
  'date',
  'timestamptz',
  'timestamp',
  'uuid',
]);

/** Prefix reserved for the compiler's own aliases. */
export const RESERVED_PREFIX = '_dq_';

export function assertIdent(name: string, what: string): string {
  if (!IDENT_RE.test(name)) {
    throw new UnsupportedQueryError(`Invalid ${what}: "${name}"`);
  }
  if (name.toLowerCase().startsWith(RESERVED_PREFIX)) {
    throw new UnsupportedQueryError(
      `${what} "${name}" uses the reserved prefix ${RESERVED_PREFIX}`
    );
  }
  return name;
}

/** `col`, `col->a->>b`. */
export function parseColumnRef(input: string): ColumnRef {
  const s = input.trim();
  const m = /^([A-Za-z_][A-Za-z0-9_]*)((?:->>?[A-Za-z0-9_$]+)*)$/.exec(s);
  if (!m) throw new UnsupportedQueryError(`Unsupported column: "${input}"`);
  const name = assertIdent(m[1], 'column');
  if (!m[2]) return { name };
  const json: NonNullable<ColumnRef['json']> = [];
  const re = /(->>?)([A-Za-z0-9_$]+)/g;
  let step: RegExpExecArray | null;
  while ((step = re.exec(m[2]))) {
    json.push({ arrow: step[1] as '->' | '->>', key: step[2] });
  }
  return { name, json };
}

/** Split at top-level commas (not inside parentheses). */
function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth < 0) throw new UnsupportedQueryError(`Unbalanced ")" in select`);
    } else if (c === ',' && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) throw new UnsupportedQueryError(`Unbalanced "(" in select`);
  parts.push(s.slice(start));
  return parts;
}

function parseItem(raw: string): SelectItem {
  const item = raw;
  if (item === '*') return { type: 'star' };
  if (item.startsWith('...')) {
    throw new UnsupportedQueryError(`Spread embeds are not supported: "${item}"`);
  }
  if (item.includes('"')) {
    throw new UnsupportedQueryError(`Quoted names are not supported: "${item}"`);
  }

  const paren = item.indexOf('(');
  if (paren !== -1) {
    if (!item.endsWith(')')) {
      throw new UnsupportedQueryError(`Unsupported select item: "${item}"`);
    }
    const head = item.slice(0, paren);
    const inner = item.slice(paren + 1, -1);
    let alias: string | undefined;
    let rest = head;
    const colon = head.indexOf(':');
    if (colon !== -1) {
      alias = assertIdent(head.slice(0, colon), 'alias');
      rest = head.slice(colon + 1);
    }
    const [relation, ...hints] = rest.split('!');
    if (relation === 'count' || relation === '') {
      throw new UnsupportedQueryError(`Aggregates are not supported: "${item}"`);
    }
    assertIdent(relation, 'embedded table');
    let isInner = false;
    let hint: string | undefined;
    for (const h of hints) {
      if (h === 'inner') isInner = true;
      else if (h === 'left') isInner = false;
      else if (hint === undefined) hint = assertIdent(h, 'embed hint');
      else throw new UnsupportedQueryError(`Too many embed hints: "${item}"`);
    }
    return {
      type: 'embed',
      relation,
      ...(alias ? { alias } : {}),
      ...(hint ? { hint } : {}),
      inner: isInner,
      select: parseSelectList(inner),
    };
  }

  let alias: string | undefined;
  let rest = item;
  // `alias:col`, but not the `::` of a cast.
  const m = /^([A-Za-z_][A-Za-z0-9_]*):(?!:)(.*)$/.exec(item);
  if (m) {
    alias = assertIdent(m[1], 'alias');
    rest = m[2];
  }
  let cast: string | undefined;
  const castAt = rest.indexOf('::');
  if (castAt !== -1) {
    cast = rest.slice(castAt + 2).toLowerCase();
    rest = rest.slice(0, castAt);
    if (!ALLOWED_CASTS.has(cast)) {
      throw new UnsupportedQueryError(`Unsupported cast: "${cast}"`);
    }
  }
  const column = parseColumnRef(rest);
  return {
    type: 'column',
    column,
    ...(alias ? { alias } : {}),
    ...(cast ? { cast } : {}),
  };
}

function parseSelectList(s: string): SelectItem[] {
  if (s === '') return [{ type: 'star' }];
  return splitTopLevel(s).map((part) => {
    if (part === '') throw new UnsupportedQueryError('Empty item in select');
    return parseItem(part);
  });
}

/** Parse a select string; whitespace outside names is ignored. */
export function parseSelect(select: string = '*'): SelectItem[] {
  // Like supabase-js: drop whitespace (no quoted names are supported).
  return parseSelectList(select.replace(/\s+/g, ''));
}
