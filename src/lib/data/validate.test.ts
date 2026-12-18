import { describe, expect, it } from 'vitest';

import type { Executor, QueryAst } from './ast';
import { DataClient } from './builder';
import { InvalidAstError, validateAst } from './validate';

const capture = () => {
  let last: QueryAst | undefined;
  const executor: Executor = {
    async execute(ast) {
      last = ast;
      return { data: null, error: null, count: null, status: 200, statusText: 'OK' };
    },
  };
  return { db: new DataClient(executor), last: () => JSON.parse(JSON.stringify(last)) };
};

describe('validateAst', () => {
  it('accepts every AST the builder produces', async () => {
    const { db, last } = capture();
    await db
      .from('contacts')
      .select('*, contact_tags!inner(tags(name)), label:name, payload->>x', { count: 'exact' })
      .eq('contact_tags.tag_id', 't')
      .or('name.ilike.*a*,and(id.lt.5,id.gt.1)')
      .in('id', [1, 2])
      .not('name', 'is', null)
      .order('created_at', { ascending: false, nullsFirst: true })
      .range(0, 9)
      .maybeSingle();
    expect(validateAst(last())).toBeTruthy();
    await db.from('t').upsert({ a: { b: [1] } }, { onConflict: 'a', ignoreDuplicates: true }).select();
    expect(validateAst(last())).toBeTruthy();
    await db.rpc('fn', { p: [1, 2] }, { count: 'exact', head: true });
    expect(validateAst(last())).toBeTruthy();
  });

  const base = { v: 1, kind: 'select', target: 'contacts', select: [{ type: 'star' }], filters: [], order: [], paging: [] };

  it.each([
    ['not an object', 'select 1'],
    ['an unknown version', { ...base, v: 2 }],
    ['an unknown kind', { ...base, kind: 'drop' }],
    ['SQL as a target', { ...base, target: 'contacts; drop table x' }],
    ['a reserved alias', { ...base, select: [{ type: 'column', column: { name: 'id' }, alias: '_dq_t0' }] }],
    ['an unknown cast', { ...base, select: [{ type: 'column', column: { name: 'id' }, cast: 'regclass' }] }],
    ['extra keys', { ...base, sql: 'select 1' }],
    ['a raw SQL operator', { ...base, filters: [{ path: [], node: { type: 'cond', column: { name: 'id' }, op: '= 1 or', value: 1 } }] }],
    ['a non-array in', { ...base, filters: [{ path: [], node: { type: 'cond', column: { name: 'id' }, op: 'in', value: 'x' } }] }],
    ['a bad JSON key', { ...base, filters: [{ path: [], node: { type: 'cond', column: { name: 'p', json: [{ arrow: '->>', key: "a'b" }] }, op: 'eq', value: 1 } }] }],
    ['a negative limit', { ...base, paging: [{ path: [], limit: -1 }] }],
    ['a fractional offset', { ...base, paging: [{ path: [], offset: 1.5 }] }],
    ['a select missing', { ...base, select: undefined }],
    ['a planned count', { ...base, count: 'planned' }],
  ])('rejects %s', (_label, input) => {
    expect(() => validateAst(input)).toThrow(InvalidAstError);
  });
});
