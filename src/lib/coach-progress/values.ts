import type { Measurements } from './types';

/**
 * Parsing for manually entered check-in values. Returns null for
 * "empty"; throws nothing — invalid input yields an `error` the form
 * can show.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Weight in kg: blank → null; otherwise 0 < kg < 1000, two decimals. */
export function parseWeightKg(
  input: string | number | null | undefined
): Parsed<number | null> {
  if (input === null || input === undefined) return { ok: true, value: null };
  const text = String(input).trim().replace(',', '.');
  if (!text) return { ok: true, value: null };
  const kg = Number(text);
  if (!Number.isFinite(kg) || kg <= 0 || kg >= 1000) {
    return { ok: false, error: 'invalid_weight' };
  }
  return { ok: true, value: Math.round(kg * 100) / 100 };
}

/** Lower-case snake_case key, e.g. "Waist (cm)" → "waist_cm". */
export function measurementKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/**
 * Measurements from label/value pairs. Blank values are dropped; a
 * non-numeric or negative value is an error.
 */
export function parseMeasurements(
  pairs: ReadonlyArray<{
    label: string;
    value: string | number | null | undefined;
  }>
): Parsed<Measurements> {
  const out: Measurements = {};
  for (const { label, value } of pairs) {
    const key = measurementKey(label);
    const text =
      value === null || value === undefined
        ? ''
        : String(value).trim().replace(',', '.');
    if (!key || !text) continue;
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0 || n > 10000) {
      return { ok: false, error: 'invalid_measurement' };
    }
    out[key] = Math.round(n * 100) / 100;
  }
  return { ok: true, value: out };
}

/** Coerce a stored measurements value (jsonb) into numbers only. */
export function readMeasurements(value: unknown): Measurements {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Measurements = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const n =
      typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

/** NUMERIC from PostgREST (string) or a number → number | null. */
export function readWeight(
  value: number | string | null | undefined
): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
