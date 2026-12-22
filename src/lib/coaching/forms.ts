import type {
  CheckinAnswers,
  CheckinAnswerValue,
  CheckinPhoto,
  CheckinQuestion,
  QuestionType,
} from './types';
import { PHOTO_SLOTS } from './types';

/**
 * Check-in forms: the default nine questions, checks on a coach's own
 * questions, and checks on a client's answers before they are saved.
 */

export type Translate = (key: string) => string;

/** The nine default questions. Labels come from the catalogue. */
export function defaultCheckinQuestions(t: Translate): CheckinQuestion[] {
  return [
    { id: 'weight', label: t('weight'), type: 'number', unit: 'kg', required: true },
    { id: 'energy', label: t('energy'), type: 'scale', required: true },
    { id: 'sleep', label: t('sleep'), type: 'scale', required: true },
    { id: 'hunger', label: t('hunger'), type: 'scale', required: true },
    { id: 'stress', label: t('stress'), type: 'scale', required: true },
    { id: 'workouts', label: t('workouts'), type: 'number', required: true },
    {
      id: 'diet',
      label: t('diet'),
      type: 'choice',
      required: true,
      options: [t('dietAll'), t('dietMost'), t('dietHalf'), t('dietLittle')],
    },
    { id: 'wins', label: t('wins'), type: 'text', required: false },
    { id: 'struggles', label: t('struggles'), type: 'text', required: false },
  ];
}

const QUESTION_TYPES: readonly QuestionType[] = [
  'number',
  'scale',
  'text',
  'choice',
  'yesno',
];
const ID_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const MAX_QUESTIONS = 20;
export const MAX_TEXT_ANSWER = 1000;

export type QuestionsCheck =
  | { ok: true; questions: CheckinQuestion[] }
  | { ok: false; error: 'empty' | 'too_many' | 'invalid' | 'duplicate_id'; index?: number };

/** Validates and cleans a coach's question list. */
export function validateQuestions(input: unknown): QuestionsCheck {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: 'empty' };
  if (input.length > MAX_QUESTIONS) return { ok: false, error: 'too_many' };
  const ids = new Set<string>();
  const out: CheckinQuestion[] = [];
  for (const [index, raw] of input.entries()) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'invalid', index };
    const q = raw as Record<string, unknown>;
    const id = typeof q.id === 'string' ? q.id.trim() : '';
    const label = typeof q.label === 'string' ? q.label.trim() : '';
    const type = q.type as QuestionType;
    if (!ID_PATTERN.test(id) || !label || label.length > 200) {
      return { ok: false, error: 'invalid', index };
    }
    if (!QUESTION_TYPES.includes(type)) return { ok: false, error: 'invalid', index };
    if (ids.has(id)) return { ok: false, error: 'duplicate_id', index };
    ids.add(id);
    const question: CheckinQuestion = { id, label, type, required: q.required === true };
    if (type === 'number' && typeof q.unit === 'string' && q.unit.trim()) {
      question.unit = q.unit.trim().slice(0, 12);
    }
    if (type === 'choice') {
      const options = Array.isArray(q.options)
        ? [...new Set(q.options.filter((o): o is string => typeof o === 'string').map((o) => o.trim()).filter(Boolean))]
        : [];
      if (options.length < 2 || options.length > 10 || options.some((o) => o.length > 80)) {
        return { ok: false, error: 'invalid', index };
      }
      question.options = options;
    }
    out.push(question);
  }
  return { ok: true, questions: out };
}

/** A label turned into a question id: "Steps per day" → "steps_per_day". */
export function questionIdFrom(label: string, taken: ReadonlySet<string>): string {
  let base = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  if (!/^[a-z]/.test(base)) base = `q_${base}`.replace(/_+$/, '');
  if (base === 'q') base = 'question';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

export type AnswerError = 'required' | 'invalid';

export interface AnswersCheck {
  ok: boolean;
  answers: CheckinAnswers;
  errors: Record<string, AnswerError>;
}

function cleanValue(q: CheckinQuestion, value: unknown): CheckinAnswerValue | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null;
  switch (q.type) {
    case 'number': {
      const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 1000) return 'invalid';
      return Math.round(n * 100) / 100;
    }
    case 'scale': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 'invalid';
    }
    case 'text': {
      if (typeof value !== 'string') return 'invalid';
      const text = value.trim();
      if (!text) return null;
      return text.length > MAX_TEXT_ANSWER ? 'invalid' : text;
    }
    case 'choice':
      return typeof value === 'string' && q.options?.includes(value) ? value : 'invalid';
    case 'yesno':
      return typeof value === 'boolean' ? value : 'invalid';
  }
}

/**
 * Checks a client's answers against the week's questions. Unknown keys
 * are dropped. A draft may leave required questions empty; a submit
 * may not.
 */
export function validateAnswers(
  questions: readonly CheckinQuestion[],
  input: unknown,
  submit: boolean
): AnswersCheck {
  const raw = input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
  const answers: CheckinAnswers = {};
  const errors: Record<string, AnswerError> = {};
  for (const q of questions) {
    const value = cleanValue(q, raw[q.id]);
    if (value === 'invalid') errors[q.id] = 'invalid';
    else if (value === null) {
      if (submit && q.required) errors[q.id] = 'required';
    } else answers[q.id] = value;
  }
  return { ok: Object.keys(errors).length === 0, answers, errors };
}

/**
 * Photos a client attached: one per slot, keys only from this account's
 * progress-photos area (the upload route made them).
 */
export function validatePhotos(input: unknown, accountId: string): CheckinPhoto[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<string>();
  const out: CheckinPhoto[] = [];
  const prefix = `${accountId}/progress-photos/`;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return null;
    const { slot, key } = raw as { slot?: unknown; key?: unknown };
    if (!PHOTO_SLOTS.includes(slot as never) || typeof key !== 'string') return null;
    if (!key.startsWith(prefix) || key.includes('..') || seen.has(slot as string)) return null;
    seen.add(slot as string);
    out.push({ slot: slot as CheckinPhoto['slot'], key });
  }
  return out;
}

/** The weight answer, when the form asks for one, as a number. */
export function weightFrom(answers: CheckinAnswers): number | null {
  const w = answers.weight;
  return typeof w === 'number' ? w : null;
}
