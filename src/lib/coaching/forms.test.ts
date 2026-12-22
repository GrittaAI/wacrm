import { describe, expect, it } from 'vitest';
import {
  defaultCheckinQuestions,
  questionIdFrom,
  validateAnswers,
  validatePhotos,
  validateQuestions,
} from './forms';

const questions = defaultCheckinQuestions((k) => k);

describe('default form', () => {
  it('has nine valid questions', () => {
    expect(questions).toHaveLength(9);
    expect(validateQuestions(questions)).toEqual({ ok: true, questions });
  });
});

describe('validateQuestions', () => {
  it('rejects empty, duplicate and malformed lists', () => {
    expect(validateQuestions([])).toEqual({ ok: false, error: 'empty' });
    expect(validateQuestions([questions[0], questions[0]])).toMatchObject({ error: 'duplicate_id', index: 1 });
    expect(validateQuestions([{ id: 'Bad Id', label: 'x', type: 'text' }])).toMatchObject({ error: 'invalid' });
    expect(validateQuestions([{ id: 'c', label: 'x', type: 'choice', options: ['one'] }])).toMatchObject({ error: 'invalid' });
    expect(validateQuestions(Array.from({ length: 21 }, (_, i) => ({ id: `q${i}`, label: 'x', type: 'text' })))).toEqual({
      ok: false, error: 'too_many',
    });
  });

  it('cleans what it keeps', () => {
    expect(
      validateQuestions([{ id: 'steps', label: '  Steps  ', type: 'number', unit: ' steps ', required: 'yes' }])
    ).toEqual({ ok: true, questions: [{ id: 'steps', label: 'Steps', type: 'number', unit: 'steps', required: false }] });
  });

  it('makes ids from labels', () => {
    expect(questionIdFrom('Steps per day', new Set())).toBe('steps_per_day');
    expect(questionIdFrom('Steps per day', new Set(['steps_per_day']))).toBe('steps_per_day_2');
    expect(questionIdFrom('10k run?', new Set())).toBe('q_10k_run');
    expect(questionIdFrom('???', new Set())).toBe('question');
  });
});

describe('validateAnswers', () => {
  it('accepts a full, valid submission and drops unknown keys', () => {
    const result = validateAnswers(
      questions,
      { weight: '79,4', energy: 7, sleep: 8, hunger: 4, stress: 3, workouts: 4, diet: 'dietMost', wins: ' PR on squat ', hacker: 1 },
      true
    );
    expect(result.ok).toBe(true);
    expect(result.answers).toEqual({
      weight: 79.4, energy: 7, sleep: 8, hunger: 4, stress: 3, workouts: 4, diet: 'dietMost', wins: 'PR on squat',
    });
  });

  it('lets a draft be incomplete but not a submit', () => {
    expect(validateAnswers(questions, { weight: 80 }, false).ok).toBe(true);
    const submit = validateAnswers(questions, { weight: 80 }, true);
    expect(submit.ok).toBe(false);
    expect(submit.errors.energy).toBe('required');
    expect(submit.errors.wins).toBeUndefined();
  });

  it('refuses out-of-range and wrong-type values', () => {
    const r = validateAnswers(questions, { weight: -1, energy: 11, diet: 'All of it', wins: 'x'.repeat(1001) }, false);
    expect(r.errors).toEqual({ weight: 'invalid', energy: 'invalid', diet: 'invalid', wins: 'invalid' });
  });
});

describe('validatePhotos', () => {
  const acct = '11111111-1111-4111-8111-111111111111';
  it('accepts one photo per slot from this account', () => {
    const photos = [
      { slot: 'front', key: `${acct}/progress-photos/a.jpg` },
      { slot: 'back', key: `${acct}/progress-photos/b.jpg` },
    ];
    expect(validatePhotos(photos, acct)).toEqual(photos);
  });

  it('refuses another account, another area, repeats and bad slots', () => {
    expect(validatePhotos([{ slot: 'front', key: `other/progress-photos/a.jpg` }], acct)).toBeNull();
    expect(validatePhotos([{ slot: 'front', key: `${acct}/avatars/a.jpg` }], acct)).toBeNull();
    expect(validatePhotos([{ slot: 'front', key: `${acct}/progress-photos/../x` }], acct)).toBeNull();
    expect(
      validatePhotos([
        { slot: 'front', key: `${acct}/progress-photos/a.jpg` },
        { slot: 'front', key: `${acct}/progress-photos/b.jpg` },
      ], acct)
    ).toBeNull();
    expect(validatePhotos([{ slot: 'top', key: `${acct}/progress-photos/a.jpg` }], acct)).toBeNull();
    expect(validatePhotos('nope', acct)).toBeNull();
  });
});
