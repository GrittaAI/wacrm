import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { DataResponse, Executor, QueryAst } from '@/lib/data/ast';
import { DataClient, type QueryBuilder } from '@/lib/data/builder';
import { CONTACT_SELECT } from '@/lib/api/v1/contacts';
import { keysetFilter } from '@/lib/api/v1/pagination';
import { contactSearchFilter } from '@/lib/contacts/search-filter';
import { findNamedParameters } from '@/server/platform/db';
import { compile, type CompileOptions } from './compile';
import { QueryError } from './errors';
import { buildSchema, SCHEMA_SQL } from './schema';

// Real pg_catalog output for a slice of the schema (all migrations applied).
const schema = buildSchema(
  readFileSync(join(__dirname, '__fixtures__/schema.json'), 'utf8')
);

const opts: CompileOptions = { exposedOnly: true, maxRows: 1000 };

/** Builder whose AST we compile instead of executing. */
const db = new DataClient({
  execute: async () => ({}) as DataResponse,
} satisfies Executor);

function sql(q: QueryBuilder<unknown>, o: CompileOptions = opts) {
  const c = compile(q.toAst(), schema, o);
  // Nothing the Data API could misread as a parameter beyond our own.
  const stray = findNamedParameters(c.sql).filter((p) => !/^:p\d+$/.test(p));
  expect(stray).toEqual([]);
  for (const p of findNamedParameters(c.sql))
    expect(p.slice(1) in c.params).toBe(true);
  return c;
}

function err(
  q: QueryBuilder<unknown> | QueryAst,
  o: CompileOptions = opts
): QueryError {
  const ast = 'toAst' in q ? q.toAst() : q;
  try {
    compile(ast, schema, o);
  } catch (e) {
    if (e instanceof QueryError) return e;
    throw e;
  }
  throw new Error('expected a QueryError');
}

describe('compile: real call sites', () => {
  it('v1 contacts list: embeds, !inner tag filter, keyset or(), limit', () => {
    const cursor = {
      createdAt: '2026-01-02T03:04:05.123456+00:00',
      id: '8b0f2f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
    };
    const q = db
      .from('contacts')
      .select(`${CONTACT_SELECT}, tag_filter:contact_tags!inner(tag_id)`)
      .eq('account_id', 'acc')
      .eq('tag_filter.tag_id', 'tag')
      .or(contactSearchFilter('ann 98')!)
      .or(keysetFilter(cursor)!)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(51);
    const c = sql(q);
    expect(c.sql).toMatchSnapshot();
    expect(c.params).toMatchSnapshot();
  });

  it('deals board: aliased to-one embeds with an FK hint', () => {
    const c = sql(
      db
        .from('deals')
        .select(
          '*, contact:contacts(*), assignee:profiles!deals_assigned_to_fkey(*)'
        )
        .eq('pipeline_id', 'p')
        .order('created_at', { ascending: false })
    );
    expect(c.sql).toMatchSnapshot();
  });

  it('message status sync: !inner parent filter', () => {
    const c = sql(
      db
        .from('messages')
        .select('id, conversation_id, status, conversations!inner(account_id)')
        .eq('message_id', 'wamid')
        .eq('conversations.account_id', 'acc')
        .maybeSingle()
    );
    expect(c.sql).toMatchSnapshot();
  });

  it('flow events: head count with a JSON-path filter', () => {
    const c = sql(
      db
        .from('flow_run_events')
        .select('id', { count: 'exact', head: true })
        .in('flow_run_id', ['r1', 'r2'])
        .eq('event_type', 'reply_received')
        .filter('payload->>meta_message_id', 'eq', 'wamid.1')
    );
    expect(c.sql).toMatchSnapshot();
    expect(c.params).toMatchSnapshot();
  });

  it('webhooks: array contains', () => {
    const c = sql(
      db
        .from('webhook_endpoints')
        .select('id, url, secret')
        .eq('account_id', 'acc')
        .eq('is_active', true)
        .contains('events', ['message.received'])
    );
    expect(c.sql).toMatch(
      /"events" @> ARRAY\(SELECT CAST\("_dq_x\d+"\."v" AS text\)/
    );
  });

  it('import tags: upsert with ignoreDuplicates', () => {
    const c = sql(
      db.from('contact_tags').upsert(
        [
          { contact_id: 'c1', tag_id: 't1' },
          { contact_id: 'c2', tag_id: 't1' },
        ],
        { onConflict: 'contact_id,tag_id', ignoreDuplicates: true }
      )
    );
    expect(c).toMatchObject({ returnsRow: false, isMutation: true });
    expect(c.sql).toMatchSnapshot();
  });

  it('pipeline settings: upsert updating every payload column', () => {
    const c = sql(
      db
        .from('pipeline_stages')
        .upsert([{ id: 's1', pipeline_id: 'p', name: 'Won', position: 3 }], {
          onConflict: 'id',
        })
        .select('*')
    );
    expect(c.sql).toMatchSnapshot();
  });

  it('broadcast claim: update with nested or() and returning', () => {
    const c = sql(
      db
        .from('conversations')
        .update({ status: 'closed', closed_at: '2026-01-01T00:00:00Z' })
        .eq('id', 'c')
        .or(
          'and(or(closed_at.is.null,closed_at.lt.2026-01-01T00:00:00Z),status.neq.closed)'
        )
        .select('id')
        .single()
    );
    expect(c.sql).toMatchSnapshot();
  });

  it('invitations: delete with an exact count', () => {
    const c = sql(
      db
        .from('tags')
        .delete({ count: 'exact' })
        .eq('id', 't')
        .eq('account_id', 'a')
    );
    expect(c.sql).toMatchSnapshot();
  });

  it('insert without columns from defaultToNull: false uses DEFAULT per row', () => {
    const c = sql(
      db
        .from('tags')
        .insert([{ name: 'a', color: 'red' }, { name: 'b' }], {
          defaultToNull: false,
        })
    );
    expect(c.sql).toContain('DEFAULT)');
  });

  it('rpc: set-returning, scalar json and void functions', () => {
    expect(
      sql(db.rpc('filter_contacts_by_tags', { p_tag_ids: ['t'], p_limit: 25 }))
        .sql
    ).toMatchSnapshot();
    expect(
      sql(db.rpc('dashboard_overview', { p_days: 7, p_tz: 'UTC' })).sql
    ).toMatchSnapshot();
    expect(sql(db.rpc('touch_presence')).sql).toMatchSnapshot();
  });

  it('caps reads at maxRows', () => {
    const c = sql(db.from('contacts').select('id').limit(5000));
    expect(Object.values(c.params)).toContain('1000');
    const small = sql(db.from('contacts').select('id').limit(10));
    expect(Object.values(small.params)).toContain('10');
  });
});

describe('compile: refusals', () => {
  it('names PostgREST errors for unknown names', () => {
    expect(err(db.from('nope').select()).code).toBe('PGRST205');
    expect(err(db.from('contacts').select('nope')).code).toBe('42703');
    expect(err(db.from('contacts').select('id').eq('nope', 1)).code).toBe(
      '42703'
    );
    expect(err(db.from('contacts').insert({ nope: 1 })).code).toBe('PGRST204');
    expect(
      err(db.from('contacts').select('id, pipeline_stages(id)')).code
    ).toBe('PGRST200');
    expect(
      err(db.from('contacts').select('id').eq('tags.name', 'x')).code
    ).toBe('PGRST108');
    expect(err(db.rpc('touch_presence', { nope: 1 })).code).toBe('PGRST202');
  });

  it('asks for a hint when two foreign keys connect the tables', () => {
    // The fixture has one deals -> profiles FK; add a second one.
    const raw = JSON.parse(
      readFileSync(join(__dirname, '__fixtures__/schema.json'), 'utf8')
    );
    raw.tables
      .find((t: { name: string }) => t.name === 'deals')
      .columns.push({
        name: 'created_by',
        type: 'uuid',
        category: 'U',
        elemType: null,
      });
    raw.foreignKeys.push({
      name: 'deals_created_by_fkey',
      table: 'deals',
      refTable: 'profiles',
      columns: ['created_by'],
      refColumns: ['id'],
    });
    const two = buildSchema(raw);
    let e: unknown;
    try {
      compile(db.from('deals').select('id, profiles(*)').toAst(), two, opts);
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(QueryError);
    expect((e as QueryError).code).toBe('PGRST201');
    expect((e as QueryError).hint).toMatch(/profiles!deals_assigned_to_fkey/);
    // The hint resolves it.
    expect(() =>
      compile(
        db
          .from('deals')
          .select('id, profiles!deals_created_by_fkey(*)')
          .toAst(),
        two,
        opts
      )
    ).not.toThrow();
  });

  it('only exposes objects granted to authenticated on the browser path', () => {
    expect(err(db.from('pending_message_statuses').select()).code).toBe(
      '42501'
    );
    expect(
      err(db.rpc('increment_flow_execution_count', { p_flow_id: 'f' })).code
    ).toBe('42501');
    // System callers may.
    expect(() =>
      compile(db.from('pending_message_statuses').select().toAst(), schema, {
        ...opts,
        exposedOnly: false,
      })
    ).not.toThrow();
  });

  it('refuses unsupported shapes', () => {
    expect(err(db.from('contacts').update({})).code).toBe('PGRST102');
    expect(err(db.rpc('touch_presence').eq('a', 1)).code).toBe('PGRST100');
    expect(err(db.from('contacts').update({ name: 'x' }).limit(1)).code).toBe(
      'PGRST100'
    );
    expect(err(db.from('contacts').select('id').eq('name->>x', 1)).code).toBe(
      '42883'
    );
  });

  it('never puts a value into the SQL text', () => {
    const evil = "x' OR 1=1; DROP TABLE contacts; --:p1";
    const c = sql(
      db
        .from('contacts')
        .select('id')
        .eq('name', evil)
        .or(`name.ilike.*${'abc'}*,phone.eq.${'1'}`)
        .in('id', [evil])
    );
    expect(c.sql).not.toContain('DROP');
    expect(Object.values(c.params)).toContain(evil);
  });
});

describe('SCHEMA_SQL', () => {
  it('is safe to send through the Data API', () => {
    expect(findNamedParameters(SCHEMA_SQL)).toEqual([]);
  });
});
