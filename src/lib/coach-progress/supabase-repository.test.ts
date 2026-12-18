import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { supabaseProgressRepository } from './supabase-repository';

/** A chainable PostgREST stand-in that records calls and returns `result`. */
function fakeDb(results: Record<string, unknown[]>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const queue = results[table] ?? [];
    const builder: Record<string, unknown> = {};
    const chain =
      (method: string) =>
      (...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      };
    for (const m of ['select', 'eq', 'upsert', 'insert', 'in', 'order']) {
      builder[m] = chain(m);
    }
    const settle = () =>
      Promise.resolve(queue.shift() ?? { data: null, error: null });
    builder.maybeSingle = settle;
    builder.single = settle;
    builder.then = (
      resolve: (v: unknown) => unknown,
      reject: (e: unknown) => unknown
    ) => settle().then(resolve, reject);
    return builder;
  });
  return { db: { from } as unknown as SupabaseClient, calls };
}

describe('supabaseProgressRepository', () => {
  it('scopes settings to the account and falls back to defaults', async () => {
    const { db, calls } = fakeDb({
      coach_progress_settings: [{ data: null, error: null }],
    });
    const settings = await supabaseProgressRepository(db).loadSettings('acc');
    expect(settings.enabled).toBe(true);
    expect(calls).toContainEqual({
      table: 'coach_progress_settings',
      method: 'eq',
      args: ['account_id', 'acc'],
    });
  });

  it('reads tag names of the contact within the account', async () => {
    const { db, calls } = fakeDb({
      contact_tags: [
        {
          data: [{ tags: { name: 'Client' } }, { tags: [{ name: 'VIP' }] }],
          error: null,
        },
      ],
    });
    expect(
      await supabaseProgressRepository(db).contactTagNames('acc', 'c1')
    ).toEqual(['Client', 'VIP']);
    expect(calls).toContainEqual({
      table: 'contact_tags',
      method: 'eq',
      args: ['tags.account_id', 'acc'],
    });
  });

  it('creates-or-finds the day entry without overwriting it', async () => {
    const { db, calls } = fakeDb({
      coach_progress_entries: [
        { data: null, error: null },
        { data: { id: 'e1' }, error: null },
      ],
    });
    const id = await supabaseProgressRepository(db).ensureEntry({
      accountId: 'acc',
      contactId: 'c1',
      entryDate: '2026-12-05',
      source: 'whatsapp',
    });
    expect(id).toBe('e1');
    const upsert = calls.find((c) => c.method === 'upsert');
    expect(upsert?.args[1]).toEqual({
      onConflict: 'contact_id,entry_date',
      ignoreDuplicates: true,
    });
  });

  it('treats a unique violation on media as a redelivery', async () => {
    const { db } = fakeDb({
      coach_progress_media: [
        { data: null, error: { code: '23505', message: 'dup' } },
      ],
    });
    const added = await supabaseProgressRepository(db).addMedia({
      accountId: 'acc',
      entryId: 'e1',
      storageKey: 'k',
      kind: 'image',
      mimeType: null,
      caption: null,
      takenAt: '2026-12-05T00:00:00Z',
      messageId: 'm1',
    });
    expect(added).toBe(false);
  });

  it('throws on other media errors', async () => {
    const { db } = fakeDb({
      coach_progress_media: [
        { data: null, error: { code: '23503', message: 'fk' } },
      ],
    });
    await expect(
      supabaseProgressRepository(db).addMedia({
        accountId: 'acc',
        entryId: 'e1',
        storageKey: 'k',
        kind: 'image',
        mimeType: null,
        caption: null,
        takenAt: '2026-12-05T00:00:00Z',
        messageId: null,
      })
    ).rejects.toThrow('progress media: fk');
  });
});
