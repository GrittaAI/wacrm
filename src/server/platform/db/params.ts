import type { SqlParameter } from '@aws-sdk/client-rds-data';

/**
 * A value tagged with the Postgres type the Data API should cast it to.
 * Plain strings are sent untyped, which Postgres can't compare against a
 * `uuid` or `timestamptz` column without an explicit cast, so wrap ids
 * with `uuid()` and dates are tagged automatically.
 */
export interface TypedValue {
  readonly __typed: 'UUID' | 'JSON' | 'TIMESTAMP' | 'DATE' | 'DECIMAL';
  readonly value: string;
}

export type SqlValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | TypedValue
  | Uint8Array
  | Record<string, unknown>
  | unknown[];

export type SqlParams = Record<string, SqlValue>;

export const uuid = (value: string): TypedValue => ({ __typed: 'UUID', value });
export const json = (value: unknown): TypedValue => ({
  __typed: 'JSON',
  value: JSON.stringify(value),
});
export const decimal = (value: string | number): TypedValue => ({
  __typed: 'DECIMAL',
  value: String(value),
});

function isTyped(v: unknown): v is TypedValue {
  return typeof v === 'object' && v !== null && '__typed' in v;
}

/** Data API timestamps: `YYYY-MM-DD HH:MM:SS[.FFF]`, UTC, no zone suffix. */
export function toDataApiTimestamp(d: Date): string {
  if (Number.isNaN(d.getTime()))
    throw new TypeError('Invalid Date passed as SQL parameter');
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

export function toSqlParameter(name: string, v: SqlValue): SqlParameter {
  if (v === null || v === undefined) return { name, value: { isNull: true } };
  if (isTyped(v)) {
    return { name, value: { stringValue: v.value }, typeHint: v.__typed };
  }
  if (v instanceof Date) {
    return {
      name,
      value: { stringValue: toDataApiTimestamp(v) },
      typeHint: 'TIMESTAMP',
    };
  }
  if (v instanceof Uint8Array) return { name, value: { blobValue: v } };
  switch (typeof v) {
    case 'string':
      return { name, value: { stringValue: v } };
    case 'boolean':
      return { name, value: { booleanValue: v } };
    case 'bigint':
      return { name, value: { longValue: Number(v) } };
    case 'number':
      if (!Number.isFinite(v))
        throw new TypeError(`Non-finite number for :${name}`);
      return Number.isInteger(v)
        ? { name, value: { longValue: v } }
        : { name, value: { doubleValue: v } };
    case 'object':
      // Arrays and plain objects go over as JSON; cast in SQL where a
      // Postgres array is wanted, e.g. `ANY(ARRAY(SELECT jsonb_array_elements_text(:ids)))`.
      return {
        name,
        value: { stringValue: JSON.stringify(v) },
        typeHint: 'JSON',
      };
    default:
      throw new TypeError(`Unsupported SQL parameter type for :${name}`);
  }
}

export function toSqlParameters(params: SqlParams = {}): SqlParameter[] {
  return Object.entries(params).map(([k, v]) => toSqlParameter(k, v));
}
