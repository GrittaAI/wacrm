import { describe, expect, it, vi } from 'vitest';

import type { DataResponse, Executor, QueryAst } from './ast';
import { DataClient, DataQueryError, UnsupportedQueryError } from './builder';

function client(response: Partial<DataResponse> = {}) {
  const seen: QueryAst[] = [];
  const executor: Executor = {
    execute: vi.fn(async (ast: QueryAst) => {
      seen.push(ast);
      return { data: [], error: null, count: null, status: 200, statusText: 'OK', ...response };
    }),
  };
  return { db: new DataClient(executor), seen, executor };
}

describe('QueryBuilder', () => {
  it('builds a select AST and runs it when awaited', async () => {
    const { db, seen } = client({ data: [{ id: 1 }] });
    const res = await db
      .from('contacts')
      .select('id, contact_tags(tags(*))', { count: 'exact' })
      .eq('account_id', 'acc')
      .in('id', [1, 2])
      .order('created_at', { ascending: false })
      .range(10, 19);
    expect(res.data).toEqual([{ id: 1 }]);
    expect(seen[0]).toMatchObject({
      v: 1,
      kind: 'select',
      target: 'contacts',
      count: 'exact',
      filters: [
        { path: [], node: { type: 'cond', column: { name: 'account_id' }, op: 'eq', value: 'acc' } },
        { path: [], node: { type: 'cond', op: 'in', value: [1, 2] } },
      ],
      order: [{ path: [], column: { name: 'created_at' }, ascending: false }],
      paging: [{ path: [], limit: 10, offset: 10 }],
    });
  });

  it('is immutable: each call returns a new builder', () => {
    const { db } = client();
    const base = db.from('contacts').select('*');
    const a = base.eq('a', 1);
    expect(base.toAst().filters).toHaveLength(0);
    expect(a.toAst().filters).toHaveLength(1);
  });

  it('routes dotted columns and referencedTable to embeds', () => {
    const { db } = client();
    const ast = db
      .from('messages')
      .select('id, conversations!inner(account_id)')
      .eq('conversations.account_id', 'acc')
      .order('created_at', { referencedTable: 'conversations' })
      .limit(5, { foreignTable: 'conversations' })
      .toAst();
    expect(ast.filters[0].path).toEqual(['conversations']);
    expect(ast.order[0].path).toEqual(['conversations']);
    expect(ast.paging[0]).toEqual({ path: ['conversations'], limit: 5 });
  });

  it('maps not, filter, match, contains, ilikeAnyOf and is', () => {
    const { db } = client();
    const ast = db
      .from('t')
      .select()
      .not('assigned_agent_id', 'is', null)
      .filter('payload->>meta_message_id', 'eq', 'wamid.1')
      .filter('id', 'not.in', '(a,b)')
      .match({ a: 1, b: true })
      .contains('events', ['message.received'])
      .ilikeAnyOf('name', ['a%', 'b%'])
      .is('deleted_at', null)
      .gte('created_at', new Date('2026-01-01T00:00:00Z'))
      .toAst();
    expect(ast.filters.map((f) => f.node)).toEqual([
      { type: 'cond', column: { name: 'assigned_agent_id' }, op: 'is', value: null, negate: true },
      {
        type: 'cond',
        column: { name: 'payload', json: [{ arrow: '->>', key: 'meta_message_id' }] },
        op: 'eq',
        value: 'wamid.1',
      },
      { type: 'cond', column: { name: 'id' }, op: 'in', value: ['a', 'b'], negate: true },
      { type: 'cond', column: { name: 'a' }, op: 'eq', value: 1 },
      { type: 'cond', column: { name: 'b' }, op: 'eq', value: true },
      { type: 'cond', column: { name: 'events' }, op: 'cs', value: ['message.received'] },
      {
        type: 'or',
        items: [
          { type: 'cond', column: { name: 'name' }, op: 'ilike', value: 'a%' },
          { type: 'cond', column: { name: 'name' }, op: 'ilike', value: 'b%' },
        ],
      },
      { type: 'cond', column: { name: 'deleted_at' }, op: 'is', value: null },
      { type: 'cond', column: { name: 'created_at' }, op: 'gte', value: '2026-01-01T00:00:00.000Z' },
    ]);
  });

  it('builds mutations with returning, counts and upsert options', () => {
    const { db } = client();
    const insert = db
      .from('contact_tags')
      .upsert([{ contact_id: 'c', tag_id: 't', skip: undefined }], {
        onConflict: 'contact_id, tag_id',
        ignoreDuplicates: true,
      })
      .select('id')
      .toAst();
    expect(insert).toMatchObject({
      kind: 'upsert',
      payload: [{ contact_id: 'c', tag_id: 't' }],
      onConflict: ['contact_id', 'tag_id'],
      ignoreDuplicates: true,
      select: [{ type: 'column', column: { name: 'id' } }],
    });
    const update = db.from('t').update({ at: new Date(0) }, { count: 'exact' }).eq('id', 1).toAst();
    expect(update).toMatchObject({ kind: 'update', payload: { at: '1970-01-01T00:00:00.000Z' }, count: 'exact' });
    expect(update.select).toBeUndefined();
    expect(db.from('t').delete({ count: 'exact' }).single().toAst()).toMatchObject({
      kind: 'delete',
      count: 'exact',
      cardinality: 'one',
    });
  });

  it('builds rpc calls', () => {
    const { db } = client();
    expect(db.rpc('touch_presence', { p_status: 'online' }).maybeSingle().toAst()).toMatchObject({
      kind: 'rpc',
      target: 'touch_presence',
      payload: { p_status: 'online' },
      cardinality: 'maybe',
    });
  });

  it('throws on unsupported features while building', () => {
    const { db } = client();
    expect(() => db.from('t').select('...x(a)')).toThrow(UnsupportedQueryError);
    expect(() => db.from('bad name')).toThrow(UnsupportedQueryError);
    expect(() => db.from('t').select().order('contact.name')).toThrow(/referencedTable/);
    expect(() => db.from('t').select().filter('a', 'fts', 'x')).toThrow(/operator/);
    expect(() => db.from('t').select().limit(-1)).toThrow(/limit/);
    expect(() => db.from('t').select().select('id')).toThrow(/already/);
  });

  it('returns executor failures as errors, or throws with throwOnError()', async () => {
    const executor: Executor = { execute: async () => Promise.reject(new TypeError('fetch failed')) };
    const db = new DataClient(executor);
    const res = await db.from('t').select();
    expect(res.error).toMatchObject({ message: 'fetch failed', code: '' });

    const failing = client({
      data: null,
      error: { message: 'dup', code: '23505', details: null, hint: null },
      status: 409,
    });
    await expect(failing.db.from('t').insert({ a: 1 }).throwOnError()).rejects.toBeInstanceOf(
      DataQueryError
    );
  });
});
