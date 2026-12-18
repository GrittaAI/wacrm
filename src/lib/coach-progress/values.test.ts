import { describe, expect, it } from 'vitest';

import {
  measurementKey,
  parseMeasurements,
  parseWeightKg,
  readMeasurements,
  readWeight,
} from './values';

describe('parseWeightKg', () => {
  it.each([
    [null, null],
    ['', null],
    ['  ', null],
    ['80', 80],
    ['80.456', 80.46],
    ['72,5', 72.5],
    [65, 65],
  ])('%j → %j', (input, value) => {
    expect(parseWeightKg(input)).toEqual({ ok: true, value });
  });

  it.each(['abc', '0', '-3', '1000', 'Infinity'])('rejects %j', (input) => {
    expect(parseWeightKg(input)).toEqual({
      ok: false,
      error: 'invalid_weight',
    });
  });
});

describe('measurements', () => {
  it('keys labels', () => {
    expect(measurementKey('Waist (cm)')).toBe('waist_cm');
    expect(measurementKey('  Body fat %  ')).toBe('body_fat');
  });

  it('parses pairs, dropping blanks', () => {
    expect(
      parseMeasurements([
        { label: 'Waist (cm)', value: '82,5' },
        { label: 'Chest', value: '' },
        { label: '', value: '3' },
        { label: 'Hips', value: 99 },
      ])
    ).toEqual({ ok: true, value: { waist_cm: 82.5, hips: 99 } });
  });

  it('rejects bad numbers', () => {
    expect(parseMeasurements([{ label: 'Waist', value: 'big' }])).toEqual({
      ok: false,
      error: 'invalid_measurement',
    });
    expect(parseMeasurements([{ label: 'Waist', value: '-1' }]).ok).toBe(false);
  });

  it('reads stored jsonb defensively', () => {
    expect(
      readMeasurements({ waist_cm: 80, chest: '100', bad: 'x', n: null })
    ).toEqual({
      waist_cm: 80,
      chest: 100,
    });
    expect(readMeasurements(null)).toEqual({});
    expect(readMeasurements([1, 2])).toEqual({});
  });

  it('reads NUMERIC weights', () => {
    expect(readWeight('80.50')).toBe(80.5);
    expect(readWeight(70)).toBe(70);
    expect(readWeight(null)).toBeNull();
    expect(readWeight('')).toBeNull();
  });
});
