/**
 * The query engine on real Postgres 16 with every migration applied
 * (CI: .github/workflows/migrations.yml, job `aws`; locally: point
 * PGHOST/PGPORT/PGUSER/PGDATABASE or DATA_TEST_DATABASE_URL at a
 * migrated database). Skipped when no database is configured.
 *
 * Proves the compiled SQL works (embeds, !inner, counts, upsert, rpc)
 * and that, through the engine, one coach can't read or change
 * another's rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connectTestDb, databaseConfigured } from './pg-executor.test-helper';

const A = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const B = 'bbbbbbbb-0000-4000-8000-0000000000b2';

type Db = Awaited<ReturnType<typeof connectTestDb>>;

describe.skipIf(!databaseConfigured())('data engine on Postgres', () => {
  let db: Db;
  let accountA: string;
  let accountB: string;
  let contactA1: string;
  let contactB: string;
  let tagVip: string;

  beforeAll(async () => {
    db = await connectTestDb();
    const q = (sql: string, values: unknown[] = []) => db.client.query(sql, values);
    // Two coaches sign up; the auth.users trigger creates their
    // accounts and profiles.
    await q(
      `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
         ($1, 'engine-a@example.test', '{"full_name":"Coach A"}'),
         ($2, 'engine-b@example.test', '{"full_name":"Coach B"}')`,
      [A, B]
    );
    const acc = await q(
      'SELECT owner_user_id, id FROM accounts WHERE owner_user_id = ANY($1::uuid[])',
      [[A, B]]
    );
    accountA = acc.rows.find((r) => r.owner_user_id === A).id;
    accountB = acc.rows.find((r) => r.owner_user_id === B).id;

    const contacts = await q(
      `INSERT INTO contacts (user_id, account_id, phone, name, created_at) VALUES
         ($1, $2, '+910000000101', 'Asha', '2026-01-01T00:00:00Z'),
         ($1, $2, '+910000000102', 'Arjun', '2026-01-02T00:00:00Z'),
         ($1, $2, '+910000000103', NULL, '2026-01-03T00:00:00Z'),
         ($3, $4, '+910000000201', 'Bela', '2026-01-01T00:00:00Z')
       RETURNING id, name`,
      [A, accountA, B, accountB]
    );
    contactA1 = contacts.rows.find((r) => r.name === 'Asha').id;
    contactB = contacts.rows.find((r) => r.name === 'Bela').id;
    const tags = await q(
      `INSERT INTO tags (user_id, account_id, name, color) VALUES
         ($1, $2, 'vip', 'gold'), ($1, $2, 'lead', 'blue'), ($3, $4, 'vip', 'red')
       RETURNING id, name, account_id`,
      [A, accountA, B, accountB]
    );
    tagVip = tags.rows.find((r) => r.name === 'vip' && r.account_id === accountA).id;
    const tagLead = tags.rows.find((r) => r.name === 'lead').id;
    await q('INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, $2), ($1, $3)', [
      contactA1,
      tagVip,
      tagLead,
    ]);
    await q(
      `INSERT INTO conversations (user_id, account_id, contact_id, status, last_message_text)
       VALUES ($1, $2, $3, 'open', 'hello'), ($4, $5, $6, 'open', 'secret of B')`,
      [A, accountA, contactA1, B, accountB, contactB]
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  describe('reads', () => {
    it('selects columns with order, limit and exact count', async () => {
      const res = await db
        .tenant(A)
        .from('contacts')
        .select('id, name, label:phone', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(0, 1);
      expect(res.error).toBeNull();
      expect(res.count).toBe(3);
      expect(res.data).toHaveLength(2);
      expect(res.data![0]).toEqual({
        id: expect.any(String),
        name: null,
        label: '+910000000103',
      });
    });

    it('counts with head: true', async () => {
      const res = await db
        .tenant(A)
        .from('contacts')
        .select('*', { count: 'exact', head: true })
        .not('name', 'is', null);
      expect(res).toMatchObject({ data: null, error: null, count: 2 });
    });

    it('reports a range past the end like PostgREST (PGRST103)', async () => {
      const res = await db
        .tenant(A)
        .from('contacts')
        .select('id', { count: 'exact' })
        .range(10, 19);
      expect(res.error?.code).toBe('PGRST103');
      expect(res.error?.details).toMatch(/only 3 rows/);
    });

    it('embeds to-many and nested to-one relations', async () => {
      const { data, error } = await db
        .tenant(A)
        .from('contacts')
        .select('id, name, contact_tags(tags(name, color))')
        .eq('id', contactA1)
        .single();
      expect(error).toBeNull();
      expect(data.contact_tags).toHaveLength(2);
      expect(data.contact_tags.map((ct: { tags: { name: string } }) => ct.tags.name).sort()).toEqual([
        'lead',
        'vip',
      ]);
    });

    it('embeds a to-one relation under an alias', async () => {
      const { data, error } = await db
        .tenant(A)
        .from('conversations')
        .select('id, status, contact:contacts(name, phone)');
      expect(error).toBeNull();
      expect(data).toEqual([
        { id: expect.any(String), status: 'open', contact: { name: 'Asha', phone: '+910000000101' } },
      ]);
    });

    it('filters parents through !inner embeds and embedded filters', async () => {
      const inner = await db
        .tenant(A)
        .from('contact_tags')
        .select('contact_id, tags!inner(name)')
        .eq('tags.name', 'vip');
      expect(inner.error).toBeNull();
      expect(inner.data).toEqual([{ contact_id: contactA1, tags: { name: 'vip' } }]);

      // Without !inner the parent rows stay and the embed is null.
      const left = await db
        .tenant(A)
        .from('contact_tags')
        .select('contact_id, tags(name)')
        .eq('tags.name', 'vip');
      expect(left.data).toHaveLength(2);
      expect(left.data!.filter((r: { tags: unknown }) => r.tags === null)).toHaveLength(1);
    });

    it('supports or(), in(), ilike(), is() and JSON-path filters', async () => {
      const t = db.tenant(A);
      const or = await t
        .from('contacts')
        .select('name')
        .or('name.ilike.*ARJ*,and(name.is.null,phone.eq.+910000000103)')
        .order('created_at');
      expect(or.error).toBeNull();
      expect(or.data).toEqual([{ name: 'Arjun' }, { name: null }]);

      const inList = await t
        .from('contacts')
        .select('name')
        .in('name', ['Asha', 'Bela', 'nobody'])
        .order('name');
      expect(inList.data).toEqual([{ name: 'Asha' }]);

      const ids = await t.from('contacts').select('id').in('id', []);
      expect(ids.data).toEqual([]);

      const json = await db
        .system()
        .from('accounts')
        .select('id')
        .filter('name', 'ilike', '%')
        .eq('id', accountA);
      expect(json.data).toEqual([{ id: accountA }]);
    });

    it('single() and maybeSingle() follow PostgREST (PGRST116)', async () => {
      const t = db.tenant(A);
      const none = await t.from('contacts').select('id').eq('phone', 'x').maybeSingle();
      expect(none).toMatchObject({ data: null, error: null });
      const missing = await t.from('contacts').select('id').eq('phone', 'x').single();
      expect(missing.error?.code).toBe('PGRST116');
      const many = await t.from('contacts').select('id').maybeSingle();
      expect(many.error?.code).toBe('PGRST116');
    });

    it('passes Postgres errors through with their SQLSTATE', async () => {
      const res = await db.tenant(A).from('contacts').select('id').eq('id', 'not-a-uuid');
      expect(res.error?.code).toBe('22P02');
    });

    it('refuses tables not granted to authenticated on the browser path', async () => {
      const res = await db.tenant(A).from('pending_message_statuses').select('*');
      expect(res.error?.code).toBe('42501');
      expect(res.status).toBe(403);
    });

    it('refuses unknown tables, columns and relationships', async () => {
      const t = db.tenant(A);
      expect((await t.from('nope').select('*')).error?.code).toBe('PGRST205');
      expect((await t.from('contacts').select('nope')).error?.code).toBe('42703');
      expect((await t.from('contacts').select('id, pipeline_stages(id)')).error?.code).toBe(
        'PGRST200'
      );
    });
  });

  describe('writes', () => {
    it('inserts and returns rows with embeds', async () => {
      const { data, error, status } = await db
        .tenant(A)
        .from('tags')
        .insert({ user_id: A, account_id: accountA, name: 'new', color: 'green' })
        .select('id, name, account:accounts(id)')
        .single();
      expect(error).toBeNull();
      expect(status).toBe(201);
      expect(data).toMatchObject({ name: 'new', account: { id: accountA } });
    });

    it('upserts on a conflict target, updating or ignoring duplicates', async () => {
      const t = db.tenant(A);
      const ignored = await t
        .from('contact_tags')
        .upsert([{ contact_id: contactA1, tag_id: tagVip }], {
          onConflict: 'contact_id,tag_id',
          ignoreDuplicates: true,
        })
        .select('id');
      expect(ignored.error).toBeNull();
      expect(ignored.data).toEqual([]);

      const updated = await t
        .from('tags')
        .upsert({ id: tagVip, user_id: A, account_id: accountA, name: 'vip', color: 'black' })
        .select('color')
        .single();
      expect(updated.error).toBeNull();
      expect(updated.data).toEqual({ color: 'black' });
    });

    it('reports unique violations as 23505', async () => {
      const { error } = await db
        .tenant(A)
        .from('contact_tags')
        .insert({ contact_id: contactA1, tag_id: tagVip });
      expect(error?.code).toBe('23505');
    });

    it('updates and deletes with counts', async () => {
      const t = db.tenant(A);
      const upd = await t
        .from('contacts')
        .update({ company: 'Acme' }, { count: 'exact' })
        .like('phone', '+9100000001*');
      expect(upd.error).toBeNull();
      expect(upd.count).toBe(3);
      expect(upd.data).toBeNull();

      const ins = await t
        .from('tags')
        .insert([
          { user_id: A, account_id: accountA, name: 'tmp1' },
          { user_id: A, account_id: accountA, name: 'tmp2' },
        ])
        .select('name');
      expect(ins.data).toEqual([{ name: 'tmp1' }, { name: 'tmp2' }]);
      const del = await t.from('tags').delete({ count: 'exact' }).in('name', ['tmp1', 'tmp2']);
      expect(del.count).toBe(2);
    });

    it('marks notifications read, where authenticated may update only read_at', async () => {
      // notifications grants UPDATE on the read_at column alone
      // (027_notifications.sql). Mark all read and tapping one must
      // still go through; any other column stays refused.
      await db.client.query(
        `INSERT INTO notifications (account_id, user_id, type, title) VALUES
           ($1, $2, 'new_message', 'one'), ($1, $2, 'new_message', 'two'),
           ($3, $4, 'new_message', 'of B')`,
        [accountA, A, accountB, B]
      );
      const t = db.tenant(A);
      const mark = await t
        .from('notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('account_id', accountA)
        .is('read_at', null);
      expect(mark.error).toBeNull();
      const left = await t
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountA)
        .is('read_at', null);
      expect(left.count).toBe(0);
      const ofB = await db
        .system()
        .from('notifications')
        .select('read_at')
        .eq('account_id', accountB)
        .single();
      expect(ofB.data).toEqual({ read_at: null });

      const rewrite = await t.from('notifications').update({ title: 'changed' }).eq('account_id', accountA);
      expect(rewrite.error?.code).toBe('42501');
      const titles = await t.from('notifications').select('title').eq('account_id', accountA);
      expect(titles.data!.map((r: { title: string }) => r.title).sort()).toEqual(['one', 'two']);
    });

    it('rolls back a mutation that single() rejects', async () => {
      const t = db.tenant(A);
      const res = await t
        .from('contacts')
        .update({ company: 'Rolled back' })
        .like('phone', '+9100000001*')
        .select('id')
        .single();
      expect(res.error?.code).toBe('PGRST116');
      const after = await t
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('company', 'Rolled back');
      expect(after.count).toBe(0);
    });
  });

  describe('rpc', () => {
    it('calls a set-returning function with array arguments', async () => {
      const { data, error } = await db.tenant(A).rpc('filter_contacts_by_tags', {
        p_tag_ids: [tagVip],
        p_limit: 10,
      });
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      expect(data[0].contact.id).toBe(contactA1);
      expect(Number(data[0].total_count)).toBe(1);
    });

    it('calls void and json functions', async () => {
      const touched = await db.tenant(A).rpc('touch_presence', { p_status: 'online' });
      expect(touched).toMatchObject({ data: null, error: null });

      const peek = await db.anon().rpc('peek_invitation', { p_token_hash: 'nope' });
      expect(peek.error).toBeNull();
      expect(peek.data).toMatchObject({ ok: false });
    });

    it('refuses functions not granted to authenticated on the browser path', async () => {
      const res = await db.tenant(A).rpc('increment_flow_execution_count', {
        p_flow_id: contactA1,
      });
      expect(res.error?.code).toBe('42501');
    });

    it('reorders a board through reorder_pipeline_stages (uuid[] argument)', async () => {
      const q = (sql: string, values: unknown[] = []) => db.client.query(sql, values);
      const board = (
        await q(`INSERT INTO pipelines (user_id, account_id, name) VALUES ($1, $2, 'Engine board') RETURNING id`, [
          A,
          accountA,
        ])
      ).rows[0].id as string;
      const stages = (
        await q(
          `INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1, 'One', 0), ($1, 'Two', 1), ($1, 'Three', 2)
           RETURNING id, name`,
          [board]
        )
      ).rows as { id: string; name: string }[];
      const id = (name: string) => stages.find((s) => s.name === name)!.id;
      const order = [id('Three'), id('One'), id('Two')];
      const res = await db.tenant(A).rpc('reorder_pipeline_stages', { p_pipeline_id: board, p_stage_ids: order });
      expect(res.error).toBeNull();
      const after = await q(`SELECT name FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position`, [board]);
      expect(after.rows.map((r) => r.name)).toEqual(['Three', 'One', 'Two']);
      // Another coach can't touch it.
      const theirs = await db.tenant(B).rpc('reorder_pipeline_stages', { p_pipeline_id: board, p_stage_ids: order.slice().reverse() });
      expect(theirs.error?.code).toBe('22023');
      const still = await q(`SELECT name FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY position`, [board]);
      expect(still.rows.map((r) => r.name)).toEqual(['Three', 'One', 'Two']);
    });

    it('moves a card through move_deal (null neighbours, jsonb result)', async () => {
      const q = (sql: string, values: unknown[] = []) => db.client.query(sql, values);
      const board = (
        await q(`INSERT INTO pipelines (user_id, account_id, name) VALUES ($1, $2, 'Engine cards') RETURNING id`, [A, accountA])
      ).rows[0].id as string;
      const stages = (
        await q(`INSERT INTO pipeline_stages (pipeline_id, name, position) VALUES ($1, 'Todo', 0), ($1, 'Done', 1) RETURNING id, name`, [board])
      ).rows as { id: string; name: string }[];
      const todo = stages.find((s) => s.name === 'Todo')!.id;
      const done = stages.find((s) => s.name === 'Done')!.id;
      const cards = (
        await q(
          `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
           VALUES ($1, $2, $3, $4, $5, 'First') RETURNING id`,
          [A, accountA, contactA1, board, todo]
        )
      ).rows[0].id as string;
      const second = (
        await q(
          `INSERT INTO deals (user_id, account_id, contact_id, pipeline_id, stage_id, title)
           VALUES ($1, $2, $3, $4, $5, 'Second') RETURNING id`,
          [A, accountA, contactA1, board, todo]
        )
      ).rows[0].id as string;
      // A new card is on top: Second, First. Move Second under First.
      const res = await db
        .tenant(A)
        .rpc('move_deal', { p_deal_id: second, p_stage_id: todo, p_before_id: cards, p_after_id: null, p_lost_reason: null });
      expect(res.error).toBeNull();
      expect((res.data as { stage_id: string }).stage_id).toBe(todo);
      const order = await q(`SELECT title FROM deals WHERE stage_id = $1 ORDER BY position`, [todo]);
      expect(order.rows.map((r) => r.title)).toEqual(['First', 'Second']);
      const moved = await db
        .tenant(A)
        .rpc('move_deal', { p_deal_id: cards, p_stage_id: done, p_before_id: null, p_after_id: null, p_lost_reason: null });
      expect(moved.error).toBeNull();
      expect((await q(`SELECT stage_id FROM deals WHERE id = $1`, [cards])).rows[0].stage_id).toBe(done);
      // Another coach can't.
      const theirs = await db
        .tenant(B)
        .rpc('move_deal', { p_deal_id: second, p_stage_id: done, p_before_id: null, p_after_id: null, p_lost_reason: null });
      expect(theirs.error?.code).toBe('22023');
    });

    it('maps RAISE errors to their SQLSTATE', async () => {
      const res = await db.tenant(A).rpc('set_member_role', {
        p_user_id: B,
        p_new_role: 'agent',
      });
      // B isn't a member of A's account: the RPC raises 42501/22023.
      expect(res.data).toBeNull();
      expect(['42501', '22023']).toContain(res.error?.code);
    });
  });

  describe('tenant isolation through the engine', () => {
    it("can't read another coach's rows, directly or through embeds", async () => {
      const t = db.tenant(A);
      const direct = await t.from('contacts').select('id').eq('id', contactB);
      expect(direct.data).toEqual([]);
      const convs = await t.from('conversations').select('last_message_text');
      expect(convs.data).toEqual([{ last_message_text: 'hello' }]);
      const all = await t.from('tags').select('account_id');
      expect(new Set(all.data!.map((r: { account_id: string }) => r.account_id))).toEqual(
        new Set([accountA])
      );
      const rpc = await t.rpc('filter_contacts_by_tags', { p_tag_ids: [], p_limit: 50 });
      expect(rpc.data.map((r: { contact: { id: string } }) => r.contact.id)).not.toContain(
        contactB
      );
    });

    it("can't update or delete another coach's rows", async () => {
      const t = db.tenant(A);
      const upd = await t
        .from('contacts')
        .update({ name: 'hijacked' })
        .eq('id', contactB)
        .select('id');
      expect(upd.data).toEqual([]);
      const del = await t.from('contacts').delete({ count: 'exact' }).eq('id', contactB);
      expect(del.count).toBe(0);
      const check = await db.system().from('contacts').select('name').eq('id', contactB).single();
      expect(check.data).toEqual({ name: 'Bela' });
    });

    it("can't insert into another coach's account", async () => {
      const res = await db
        .tenant(A)
        .from('contacts')
        .insert({ user_id: A, account_id: accountB, phone: '+910000000999' });
      expect(res.error?.code).toBe('42501');
    });

    it('the system client sees every account', async () => {
      const res = await db
        .system()
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .in('account_id', [accountA, accountB]);
      expect(res.count).toBe(4);
    });
  });
});
