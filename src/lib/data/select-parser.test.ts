import { describe, expect, it } from 'vitest';

import { parseColumnRef, parseSelect, UnsupportedQueryError } from './select-parser';

describe('parseSelect', () => {
  it('parses star, columns, aliases and casts', () => {
    expect(parseSelect('*, id, label:name, created_at::text')).toEqual([
      { type: 'star' },
      { type: 'column', column: { name: 'id' } },
      { type: 'column', column: { name: 'name' }, alias: 'label' },
      { type: 'column', column: { name: 'created_at' }, cast: 'text' },
    ]);
  });

  it('defaults to * and ignores whitespace', () => {
    expect(parseSelect()).toEqual([{ type: 'star' }]);
    expect(parseSelect(' id ,\n name ')).toEqual([
      { type: 'column', column: { name: 'id' } },
      { type: 'column', column: { name: 'name' } },
    ]);
  });

  it('parses embeds with aliases, hints, !inner and nesting', () => {
    expect(
      parseSelect(
        '*, contact:contacts(*), assignee:profiles!deals_assigned_to_fkey(id), conversations!inner(contact_id, contacts(name))'
      )
    ).toEqual([
      { type: 'star' },
      { type: 'embed', relation: 'contacts', alias: 'contact', inner: false, select: [{ type: 'star' }] },
      {
        type: 'embed',
        relation: 'profiles',
        alias: 'assignee',
        hint: 'deals_assigned_to_fkey',
        inner: false,
        select: [{ type: 'column', column: { name: 'id' } }],
      },
      {
        type: 'embed',
        relation: 'conversations',
        inner: true,
        select: [
          { type: 'column', column: { name: 'contact_id' } },
          {
            type: 'embed',
            relation: 'contacts',
            inner: false,
            select: [{ type: 'column', column: { name: 'name' } }],
          },
        ],
      },
    ]);
  });

  it('parses JSON paths', () => {
    expect(parseColumnRef('payload->>meta_message_id')).toEqual({
      name: 'payload',
      json: [{ arrow: '->>', key: 'meta_message_id' }],
    });
    expect(parseColumnRef('a->b->>c').json).toHaveLength(2);
  });

  it.each([
    ['...contacts(name)', /Spread/],
    ['count()', /Aggregates/],
    ['"quoted"', /Quoted/],
    ['id::regclass', /cast/],
    ['contacts(id', /Unbalanced/],
    ['id,,name', /Empty/],
    ['a;drop', /Unsupported column/],
    ['_dq_t0', /reserved/],
    ['t!a!b(id)', /Too many/],
  ])('rejects %s', (input, message) => {
    expect(() => parseSelect(input)).toThrow(UnsupportedQueryError);
    expect(() => parseSelect(input)).toThrow(message);
  });
});
