import { describe, expect, it } from 'vitest';
import {
  decimal,
  json,
  toDataApiTimestamp,
  toSqlParameter,
  uuid,
} from './params';

describe('toSqlParameter', () => {
  it('maps scalars to the matching Data API field', () => {
    expect(toSqlParameter('s', 'hi')).toEqual({
      name: 's',
      value: { stringValue: 'hi' },
    });
    expect(toSqlParameter('b', false)).toEqual({
      name: 'b',
      value: { booleanValue: false },
    });
    expect(toSqlParameter('i', 42)).toEqual({
      name: 'i',
      value: { longValue: 42 },
    });
    expect(toSqlParameter('f', 1.5)).toEqual({
      name: 'f',
      value: { doubleValue: 1.5 },
    });
    expect(toSqlParameter('n', null)).toEqual({
      name: 'n',
      value: { isNull: true },
    });
    expect(toSqlParameter('u', undefined)).toEqual({
      name: 'u',
      value: { isNull: true },
    });
  });

  it('tags uuids, json, decimals and dates', () => {
    expect(toSqlParameter('id', uuid('abc'))).toEqual({
      name: 'id',
      value: { stringValue: 'abc' },
      typeHint: 'UUID',
    });
    expect(toSqlParameter('j', json({ a: 1 }))).toMatchObject({
      typeHint: 'JSON',
      value: { stringValue: '{"a":1}' },
    });
    expect(toSqlParameter('d', decimal('9.99'))).toMatchObject({
      typeHint: 'DECIMAL',
    });
    expect(toSqlParameter('t', new Date('2026-12-18T09:30:00.123Z'))).toEqual({
      name: 't',
      value: { stringValue: '2026-12-18 09:30:00.123' },
      typeHint: 'TIMESTAMP',
    });
  });

  it('sends plain objects and arrays as JSON', () => {
    expect(toSqlParameter('o', { tags: ['a'] })).toEqual({
      name: 'o',
      value: { stringValue: '{"tags":["a"]}' },
      typeHint: 'JSON',
    });
  });

  it("rejects values Postgres can't receive", () => {
    expect(() => toSqlParameter('x', Number.NaN)).toThrow();
    expect(() => toDataApiTimestamp(new Date('nope'))).toThrow();
  });
});
