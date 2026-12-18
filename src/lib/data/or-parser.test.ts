import { describe, expect, it } from 'vitest';

import { parseFilterValue, parseLogic, parseOperator } from './or-parser';

describe('parseLogic', () => {
  it('parses the keyset cursor filter (src/lib/api/v1/pagination.ts)', () => {
    const ts = '2026-01-02T03:04:05.123456+00:00';
    const id = '8b0f2f4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
    expect(
      parseLogic('or', `created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${id})`)
    ).toEqual({
      type: 'or',
      items: [
        { type: 'cond', column: { name: 'created_at' }, op: 'lt', value: ts },
        {
          type: 'and',
          items: [
            { type: 'cond', column: { name: 'created_at' }, op: 'eq', value: ts },
            { type: 'cond', column: { name: 'id' }, op: 'lt', value: id },
          ],
        },
      ],
    });
  });

  it('parses nested or/and and is/not (broadcast-resume claim)', () => {
    const tree = parseLogic(
      'or',
      'and(or(delivery_locked_at.is.null,delivery_locked_at.lt.2026-01-01T00:00:00.000Z),or(delivery_lease_until.is.null,delivery_lease_until.lt.2026-01-01T00:01:00.000Z))'
    );
    expect(tree.items[0]).toMatchObject({ type: 'and', items: [{ type: 'or' }, { type: 'or' }] });
    const inner = (tree.items[0] as { items: { items: unknown[] }[] }).items[0].items[0];
    expect(inner).toEqual({
      type: 'cond',
      column: { name: 'delivery_locked_at' },
      op: 'is',
      value: null,
    });
  });

  it('parses ilike patterns, negation and quoted in-lists', () => {
    expect(
      parseLogic('or', 'name.ilike.*ann\\_x*,phone.not.is.null,status.in.(open,"a, b")')
        .items
    ).toEqual([
      { type: 'cond', column: { name: 'name' }, op: 'ilike', value: '*ann\\_x*' },
      { type: 'cond', column: { name: 'phone' }, op: 'is', value: null, negate: true },
      { type: 'cond', column: { name: 'status' }, op: 'in', value: ['open', 'a, b'] },
    ]);
    expect(parseLogic('or', 'not.and(a.eq.1,b.eq.2)').items[0]).toMatchObject({
      type: 'and',
      negate: true,
    });
  });

  it('rejects unknown operators and malformed input', () => {
    expect(() => parseLogic('or', 'a.fts.x')).toThrow(/operator/);
    expect(() => parseLogic('or', 'a.eq.1,and(b.eq.2')).toThrow(/Unbalanced/);
    expect(() => parseLogic('or', '')).toThrow(/Empty/);
    expect(() => parseLogic('or', 'justacolumn')).toThrow();
  });
});

describe('filter values', () => {
  it('parses in-lists and is-values', () => {
    expect(parseFilterValue('in', '()')).toEqual([]);
    expect(parseFilterValue('is', 'TRUE')).toBe(true);
    expect(() => parseFilterValue('is', 'maybe')).toThrow();
    expect(() => parseFilterValue('in', 'a,b')).toThrow();
  });

  it('parses operators with not.', () => {
    expect(parseOperator('not.eq')).toEqual({ op: 'eq', negate: true });
    expect(() => parseOperator('match')).toThrow();
  });
});
