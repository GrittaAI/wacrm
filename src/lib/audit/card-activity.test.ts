import { describe, expect, it } from 'vitest';
import { formatCurrency } from '@/lib/currency';
import {
  actorOf,
  createdSource,
  dayKey,
  describeRow,
  describeRows,
  foldRows,
  groupByDay,
  mergePages,
  nextCursor,
  type CardActivityRow,
  type DescribeContext,
} from './card-activity';

const ctx: DescribeContext = {
  stageName: (s) => (s ? (s.key === 'new' ? 'New (translated)' : s.name) : 'a removed stage'),
  money: (v, c) => formatCurrency(v, c),
  currency: 'INR',
  lostReason: (r) => ({ price: 'Too expensive' })[r] ?? r,
  date: (d) => `date(${d})`,
  time: (iso) => `time(${iso})`,
  clientStatus: (s) => `status(${s})`,
  formerMember: 'Former member',
  otherContact: 'another contact',
  sourceName: (s) => ({ whatsapp: 'WhatsApp', meta_ad: 'Meta ad', referral: 'Referral' })[s] ?? s,
};

let n = 0;
function row(over: Partial<CardActivityRow>): CardActivityRow {
  n += 1;
  return {
    entry_key: `a${String(n).padStart(19, '0')}`,
    occurred_at: '2026-12-24T10:32:00.123456+00:00',
    kinds: [],
    action: 'update',
    record_table: 'deals',
    record_id: 'deal-1',
    record_label: 'Karan Mehta',
    changes: {},
    actor_user_id: 'user-1',
    actor_name: 'Ritu',
    actor_role: 'agent',
    actor_kind: null,
    actor_label: null,
    extra: null,
    ...over,
  };
}

describe('who did it', () => {
  it('names a person with their role, an automation, the AI, the system, a chat day', () => {
    expect(actorOf(row({}))).toEqual({ type: 'person', name: 'Ritu', role: 'agent' });
    expect(actorOf(row({ actor_user_id: null, actor_name: null, actor_role: null, actor_kind: 'automation', actor_label: 'Welcome flow' }))).toEqual({
      type: 'automation',
      name: 'Welcome flow',
    });
    expect(actorOf(row({ actor_user_id: null, actor_kind: 'ai' }))).toEqual({ type: 'ai' });
    expect(actorOf(row({ actor_user_id: null, actor_name: null, actor_role: null, actor_kind: 'website_form', actor_label: 'Website form' }))).toEqual({
      type: 'website_form',
    });
    expect(actorOf(row({ actor_user_id: null, actor_name: null }))).toEqual({ type: 'system' });
    expect(actorOf(row({ record_table: 'conversations', action: 'messages', actor_user_id: null }))).toEqual({ type: 'chat' });
  });

  it('a person wins over a stray automation label', () => {
    expect(actorOf(row({ actor_kind: 'automation', actor_label: 'x' })).type).toBe('person');
  });
});

describe('where a card came from', () => {
  it('WhatsApp enquiry, automation, by hand, system', () => {
    expect(createdSource(row({ action: 'create', actor_user_id: null, changes: { conversation_id: [null, 'c1'] } }))).toBe('whatsapp');
    expect(createdSource(row({ action: 'create', actor_user_id: null, actor_kind: 'automation', changes: { conversation_id: [null, 'c1'] } }))).toBe(
      'automation',
    );
    expect(createdSource(row({ action: 'create', changes: { conversation_id: [null, 'c1'] } }))).toBe('hand');
    expect(createdSource(row({ action: 'create', actor_user_id: null, changes: {} }))).toBe('system');
  });

  it('a created entry is one line under All only', () => {
    const lines = describeRow(row({ action: 'create', actor_user_id: null, changes: { conversation_id: [null, 'c1'] } }), ctx);
    expect(lines.map((l) => [l.kind, l.icon, l.message])).toEqual([['other', 'created', 'created.whatsapp']]);
  });
});

describe('deal changes', () => {
  it('a stage move names both stages (built-in ones in the user language); a removed stage says so', () => {
    const lines = describeRow(
      row({
        changes: { stage_id: ['s-new', 's-replied'] },
        extra: { stages: { 's-new': { name: 'New', key: 'new' }, 's-replied': { name: 'Replied', key: 'replied' } } },
      }),
      ctx,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'stage', icon: 'move', message: 'stageMoved', values: { from: 'New (translated)', to: 'Replied' } });
    const gone = describeRow(row({ changes: { stage_id: ['s-x', 's-replied'] }, extra: { stages: { 's-replied': { name: 'Replied', key: null } } } }), ctx);
    expect(gone[0].values).toEqual({ from: 'a removed stage', to: 'Replied' });
  });

  it('the value in rupees with Indian grouping, before and after', () => {
    const [l] = describeRow(row({ changes: { value: [5000, 120000] } }), ctx);
    expect(l).toMatchObject({ kind: 'edit', message: 'valueChanged', values: { from: '₹5,000', to: '₹1,20,000' } });
  });

  it('the value and the currency together: each side in its own currency, one line', () => {
    const lines = describeRow(row({ changes: { value: [100, 8000], currency: ['USD', 'INR'] } }), ctx);
    expect(lines.map((l) => l.values)).toEqual([{ from: '$100', to: '₹8,000' }]);
  });

  it('a currency switch alone is its own line', () => {
    expect(describeRow(row({ changes: { currency: ['USD', 'INR'] } }), ctx).map((l) => l.message)).toEqual(['currencyChanged']);
  });

  it('a move to Lost with its reason is one Stage moves line, naming the stage it left; won and reopened too', () => {
    const extra = { stages: { a: { name: 'Replied', key: 'replied' }, b: { name: 'Lost', key: 'lost' } } };
    const lost = describeRow(row({ changes: { stage_id: ['a', 'b'], status: ['open', 'lost'], lost_reason: [null, 'price'] }, extra }), ctx);
    expect(lost.map((l) => [l.kind, l.message, l.values])).toEqual([
      ['stage', 'lostBecauseFrom', { reason: 'Too expensive', from: 'Replied' }],
    ]);
    expect(
      describeRow(row({ changes: { stage_id: ['a', 'b'], status: ['open', 'lost'] }, extra }), ctx).map((l) => [l.message, l.values]),
    ).toEqual([['lostFrom', { from: 'Replied' }]]);
    expect(
      describeRow(row({ changes: { stage_id: ['a', 'b'], status: ['open', 'won'] }, extra }), ctx).map((l) => [l.kind, l.icon, l.message, l.values]),
    ).toEqual([['stage', 'won', 'wonFrom', { from: 'Replied' }]]);
    expect(
      describeRow(row({ changes: { stage_id: ['b', 'a'], status: ['lost', 'open'] }, extra }), ctx).map((l) => [l.icon, l.message, l.values]),
    ).toEqual([['reopen', 'reopenedMoved', { from: 'Lost', to: 'Replied' }]]);
    // A stage move that leaves the status alone is still a plain move.
    expect(describeRow(row({ changes: { stage_id: ['a', 'b'], status: ['open', 'open'] }, extra }), ctx).map((l) => l.message)).toEqual([
      'stageMoved',
    ]);
    expect(describeRow(row({ changes: { status: ['open', 'won'] } }), ctx).map((l) => l.message)).toEqual(['won']);
    expect(describeRow(row({ changes: { status: ['won', 'open'] } }), ctx).map((l) => l.message)).toEqual(['reopened']);
    expect(describeRow(row({ changes: { status: ['open', 'lost'] } }), ctx).map((l) => l.message)).toEqual(['lost']);
  });

  it('a lost reason changed on its own is an edit, old -> new (set and cleared too)', () => {
    expect(describeRow(row({ changes: { lost_reason: ['timing', 'price'] } }), ctx).map((l) => [l.kind, l.message, l.values])).toEqual([
      ['edit', 'lostReasonChanged', { from: 'timing', to: 'Too expensive' }],
    ]);
    expect(describeRow(row({ changes: { lost_reason: [null, 'price'] } }), ctx).map((l) => [l.message, l.values])).toEqual([
      ['lostReasonSet', { reason: 'Too expensive' }],
    ]);
    expect(describeRow(row({ changes: { lost_reason: ['price', null] } }), ctx).map((l) => [l.message, l.values])).toEqual([
      ['lostReasonCleared', { from: 'Too expensive' }],
    ]);
  });

  it('the contact: linked, unlinked, changed; a contact the caller can\'t see is "another contact"', () => {
    const extra = { contacts: { c1: 'Asha', c2: 'Ravi' } };
    expect(describeRow(row({ changes: { contact_id: [null, 'c1'] }, extra }), ctx)[0]).toMatchObject({ message: 'contactLinked', values: { to: 'Asha' } });
    expect(describeRow(row({ changes: { contact_id: ['c1', null] }, extra }), ctx)[0]).toMatchObject({ message: 'contactUnlinked', values: { from: 'Asha' } });
    expect(describeRow(row({ changes: { contact_id: ['c1', 'c2'] }, extra }), ctx)[0]).toMatchObject({
      message: 'contactChanged',
      values: { from: 'Asha', to: 'Ravi' },
    });
    expect(describeRow(row({ changes: { contact_id: ['hidden', 'c2'] }, extra }), ctx)[0].values).toEqual({ from: 'another contact', to: 'Ravi' });
  });

  it('two updates of the card in the same instant by the same person are one entry (no duplicate won line)', () => {
    const extra = { stages: { a: { name: 'Replied', key: 'replied' }, b: { name: 'Won', key: 'won' } } };
    const at = '2026-12-23T10:00:00Z';
    const rows = [
      row({ entry_key: 'a2', occurred_at: at, kinds: ['stage'], changes: { status: ['open', 'won'] } }),
      row({ entry_key: 'a1', occurred_at: at, kinds: ['stage'], changes: { stage_id: ['a', 'b'] }, extra }),
    ];
    expect(foldRows(rows)).toHaveLength(1);
    expect(describeRows(rows, ctx, 'all').map((l) => [l.message, l.values])).toEqual([['wonFrom', { from: 'Replied' }]]);
    // Not merged: another instant, another person, or the same field twice.
    expect(foldRows([rows[0], { ...rows[1], occurred_at: '2026-12-23T10:00:01Z' }])).toHaveLength(2);
    expect(foldRows([rows[0], { ...rows[1], actor_user_id: 'someone-else' }])).toHaveLength(2);
    expect(foldRows([rows[0], { ...rows[1], changes: { status: ['won', 'open'] } }])).toHaveLength(2);
  });

  it('assignee given, changed and taken off, by name; someone who left reads as a former member', () => {
    const extra = { people: { p1: 'Ritu', p2: 'Asha' } };
    expect(describeRow(row({ changes: { assigned_to: [null, 'p1'] }, extra }), ctx)[0]).toMatchObject({ message: 'assigned', values: { to: 'Ritu' } });
    expect(describeRow(row({ changes: { assigned_to: ['p1', 'p2'] }, extra }), ctx)[0]).toMatchObject({
      message: 'reassigned',
      values: { from: 'Ritu', to: 'Asha' },
    });
    expect(describeRow(row({ changes: { assigned_to: ['p9', null] }, extra }), ctx)[0]).toMatchObject({
      message: 'unassigned',
      values: { from: 'Former member' },
    });
  });

  it('title and close date, with old and new', () => {
    const lines = describeRow(row({ changes: { title: ['A', 'B'], expected_close_date: ['2026-12-30', '2027-01-15'] } }), ctx);
    expect(lines.map((l) => [l.message, l.values])).toEqual([
      ['titleChanged', { from: 'A', to: 'B' }],
      ['closeDateChanged', { from: 'date(2026-12-30)', to: 'date(2027-01-15)' }],
    ]);
    expect(describeRow(row({ changes: { expected_close_date: [null, '2027-01-15'] } }), ctx)[0].message).toBe('closeDateSet');
    expect(describeRow(row({ changes: { expected_close_date: ['2027-01-15', null] } }), ctx)[0].message).toBe('closeDateCleared');
  });

  it('one entry with a stage move and a value edit is two lines, each under its own chip', () => {
    const r = row({ changes: { stage_id: ['a', 'b'], value: [0, 18000] } });
    expect(describeRow(r, ctx).map((l) => l.kind)).toEqual(['stage', 'edit']);
    expect(describeRows([r], ctx, 'stage').map((l) => l.message)).toEqual(['stageMoved']);
    expect(describeRows([r], ctx, 'edit').map((l) => l.message)).toEqual(['valueChanged']);
    expect(describeRows([r], ctx, 'all')).toHaveLength(2);
    // Line ids stay unique inside the entry.
    const ids = describeRow(r, ctx).map((l) => l.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("the card's notes field shows with its text, under Notes", () => {
    expect(describeRow(row({ changes: { notes: [null, 'Call after 6'] } }), ctx)[0]).toMatchObject({
      kind: 'note',
      message: 'cardNotesChanged',
      detail: 'Call after 6',
    });
  });

  it('fields the card does not show give no line', () => {
    expect(describeRow(row({ changes: { closed_at: [null, 'x'], conversation_id: ['a', 'b'] } }), ctx)).toEqual([]);
  });

  it('deleted', () => {
    expect(describeRow(row({ action: 'delete' }), ctx).map((l) => [l.icon, l.message])).toEqual([['deleted', 'deleted']]);
  });
});

describe('the contact, notes and client', () => {
  it('tags added and removed, by name', () => {
    expect(describeRow(row({ record_table: 'contacts', action: 'tag_added', changes: { tag: [null, 'Hot lead'] } }), ctx)[0]).toMatchObject({
      kind: 'edit',
      icon: 'tag',
      message: 'tagAdded',
      values: { tag: 'Hot lead' },
    });
    expect(describeRow(row({ record_table: 'contacts', action: 'tag_removed', changes: { tag: ['Hot lead', null] } }), ctx)[0].values).toEqual({
      tag: 'Hot lead',
    });
  });

  it('name and phone changes; other contact fields give no line', () => {
    const lines = describeRow(
      row({ record_table: 'contacts', changes: { name: ['Karan Mehta', 'Karan M.'], phone: ['+91 1', '+91 2'], avatar_url: [null, 'x'] } }),
      ctx,
    );
    expect(lines.map((l) => [l.message, l.values])).toEqual([
      ['nameChanged', { from: 'Karan Mehta', to: 'Karan M.' }],
      ['phoneChanged', { from: '+91 1', to: '+91 2' }],
    ]);
  });

  it('notes added, edited and deleted, with their text', () => {
    const t = 'contact_notes';
    expect(describeRow(row({ record_table: t, action: 'create', changes: { note_text: [null, 'Hi'] } }), ctx)[0]).toMatchObject({
      message: 'noteAdded',
      detail: 'Hi',
    });
    expect(describeRow(row({ record_table: t, action: 'update', changes: { note_text: ['Hi', 'Hello'] } }), ctx)[0]).toMatchObject({
      message: 'noteEdited',
      detail: 'Hello',
    });
    expect(describeRow(row({ record_table: t, action: 'delete', changes: { note_text: ['Hello', null] } }), ctx)[0]).toMatchObject({
      message: 'noteDeleted',
      detail: 'Hello',
    });
  });

  it('became a client, with the package', () => {
    expect(describeRow(row({ record_table: 'coaching_clients', action: 'create', changes: { package_name: [null, '8-week plan'] } }), ctx)[0]).toMatchObject({
      icon: 'client',
      message: 'clientCreated',
      values: { package: '8-week plan' },
    });
  });
});

describe('a day of WhatsApp chat', () => {
  const chat = (extra: Record<string, unknown>) =>
    row({ record_table: 'conversations', action: 'messages', actor_user_id: null, entry_key: 'm20261223:c1', extra: { conversation_id: 'c1', ...extra } });

  it('one line: count, who replied last and when, and the chat to open', () => {
    const [l] = describeRow(chat({ count: 6, last_reply_by: 'person', last_reply_name: 'Sana', last_reply_at: '2026-12-23T10:42:00+00:00' }), ctx);
    expect(l).toMatchObject({
      kind: 'message',
      icon: 'message',
      message: 'chatDay',
      chatId: 'c1',
      // The time shows once, under the line (not in the sentence too).
      values: { count: 6, by: 'person', name: 'Sana' },
      actor: { type: 'chat' },
    });
  });

  it('the AI, an automation, or no reply yet', () => {
    expect(describeRow(chat({ count: 2, last_reply_by: 'ai', last_reply_at: '2026-12-23T10:42:00Z' }), ctx)[0].values.by).toBe('ai');
    expect(describeRow(chat({ count: 2, last_reply_by: 'automation', last_reply_at: '2026-12-23T10:42:00Z' }), ctx)[0].values.by).toBe('automation');
    expect(describeRow(chat({ count: 1, last_reply_by: null, last_reply_at: null }), ctx)[0].values).toMatchObject({ by: 'none' });
  });
});

describe('days and pages', () => {
  it('groups by the day in the given zone (India rolls over at 18:30 UTC)', () => {
    const lines = describeRows(
      [
        row({ occurred_at: '2026-12-23T19:00:00Z', changes: { title: ['a', 'b'] } }),
        row({ occurred_at: '2026-12-23T18:00:00Z', changes: { title: ['b', 'c'] } }),
        row({ occurred_at: '2026-12-22T09:00:00Z', changes: { title: ['c', 'd'] } }),
      ],
      ctx,
      'all',
    );
    expect(groupByDay(lines, 'Asia/Kolkata').map((d) => [d.day, d.lines.length])).toEqual([
      ['2026-12-24', 1],
      ['2026-12-23', 1],
      ['2026-12-22', 1],
    ]);
    expect(groupByDay(lines, 'UTC').map((d) => [d.day, d.lines.length])).toEqual([
      ['2026-12-23', 2],
      ['2026-12-22', 1],
    ]);
    expect(dayKey('2026-12-23T19:00:00Z', 'Not/AZone')).toBe('2026-12-23');
  });

  it('a full page has a next page from its last entry; a short page is the last', () => {
    const page = Array.from({ length: 3 }, () => row({}));
    expect(nextCursor(page, 3)).toEqual({ at: page[2].occurred_at, key: page[2].entry_key });
    expect(nextCursor(page.slice(0, 2), 3)).toBeNull();
  });

  it('adding a page drops entries already shown', () => {
    const a = row({});
    const b = row({});
    const c = row({});
    expect(mergePages([a, b], [b, c]).map((r) => r.entry_key)).toEqual([a.entry_key, b.entry_key, c.entry_key]);
  });
});

describe('lead source (part 5)', () => {
  it('a system card from an ad, a lead form or the website names it', () => {
    const sys = (source: string) =>
      createdSource(row({ action: 'create', actor_user_id: null, changes: { lead_source: [null, source], conversation_id: [null, 'c1'] } }));
    expect(sys('meta_ad')).toBe('meta_ad');
    expect(sys('meta_lead_form')).toBe('meta_lead_form');
    expect(sys('website')).toBe('website');
    expect(sys('whatsapp')).toBe('whatsapp');
    expect(createdSource(row({ action: 'create', changes: { lead_source: [null, 'website'] } }))).toBe('hand');
  });

  it('a card source set or changed is an edit line', () => {
    expect(describeRow(row({ changes: { lead_source: [null, 'meta_ad'] } }), ctx).map((l) => [l.kind, l.message, l.values])).toEqual([
      ['edit', 'leadSourceSet', { to: 'Meta ad' }],
    ]);
    expect(
      describeRow(row({ changes: { lead_source: ['whatsapp', 'referral'], lead_source_detail: [{}, { referred_by_contact_id: 'x' }] } }), ctx).map(
        (l) => [l.kind, l.message, l.values],
      ),
    ).toEqual([['edit', 'leadSourceChanged', { from: 'WhatsApp', to: 'Referral' }]]);
  });

  it("a contact's source change shows on its card, and a detail-only change too", () => {
    expect(
      describeRow(row({ record_table: 'contacts', changes: { lead_source: ['whatsapp', 'referral'] } }), ctx).map((l) => [l.kind, l.message, l.values]),
    ).toEqual([['edit', 'leadSourceChanged', { from: 'WhatsApp', to: 'Referral' }]]);
    expect(
      describeRow(row({ record_table: 'contacts', changes: { lead_source_detail: [{}, { note: 'x' }] } }), ctx).map((l) => l.message),
    ).toEqual(['leadSourceDetailChanged']);
  });
});
