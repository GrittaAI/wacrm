/**
 * Editing the Enquiries board's columns. New, Won and Lost carry the
 * board's own logic (new chats land in New, Won makes a client, Lost
 * asks why), so they can be renamed but not removed, and New always
 * comes first with Won and Lost last. Everything in between is the
 * coach's to add, rename, reorder and delete.
 */
import { isEnquiryStageKey, type EnquiryStageKey } from './enquiries';

export interface EditableStage {
  id: string;
  name: string;
  color: string;
  position: number;
  stage_key: string | null;
}

/** Stages the board can't do without. */
export const LOCKED_STAGE_KEYS: readonly EnquiryStageKey[] = ['new', 'won', 'lost'];

/** The names the board is created with, before anyone renames them. */
export const DEFAULT_STAGE_NAMES: Record<EnquiryStageKey, string> = {
  new: 'New',
  replied: 'Replied',
  call_booked: 'Call booked',
  payment_pending: 'Payment pending',
  won: 'Won',
  lost: 'Lost',
};

export const STAGE_COLORS = [
  '#3b82f6',
  '#14b8a6',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#f97316',
  '#06b6d4',
  '#84cc16',
] as const;

export const MAX_STAGE_NAME = 40;

export function stageKeyOf(stage: Pick<EditableStage, 'stage_key'>): EnquiryStageKey | null {
  return isEnquiryStageKey(stage.stage_key) ? stage.stage_key : null;
}

export function isLockedStage(stage: Pick<EditableStage, 'stage_key'>): boolean {
  const key = stageKeyOf(stage);
  return key !== null && LOCKED_STAGE_KEYS.includes(key);
}

/** Still called what the board named it, so it can show in the coach's language. */
export function hasDefaultName(stage: Pick<EditableStage, 'stage_key' | 'name'>): boolean {
  const key = stageKeyOf(stage);
  return key !== null && stage.name.trim() === DEFAULT_STAGE_NAMES[key];
}

/** 0 for New, 2 for Won, 3 for Lost, 1 for everything in between. */
function band(stage: Pick<EditableStage, 'stage_key'>): number {
  const key = stageKeyOf(stage);
  if (key === 'new') return 0;
  if (key === 'won') return 2;
  if (key === 'lost') return 3;
  return 1;
}

/** The order the board shows its columns in. */
export function orderStages<T extends EditableStage>(stages: readonly T[]): T[] {
  return [...stages].sort((a, b) => band(a) - band(b) || a.position - b.position);
}

/** Positions 0..n-1 in board order. */
export function renumber<T extends EditableStage>(stages: readonly T[]): T[] {
  return orderStages(stages).map((s, i) => ({ ...s, position: i }));
}

/** Whether a stage can move one place left (-1) or right (+1). */
export function canMove(stages: readonly EditableStage[], id: string, dir: -1 | 1): boolean {
  const ordered = orderStages(stages);
  const i = ordered.findIndex((s) => s.id === id);
  if (i < 0 || band(ordered[i]) !== 1) return false;
  const j = i + dir;
  return j >= 0 && j < ordered.length && band(ordered[j]) === 1;
}

/** Swaps a middle stage with its neighbour. */
export function moveStage<T extends EditableStage>(stages: readonly T[], id: string, dir: -1 | 1): T[] {
  const ordered = renumber(stages);
  if (!canMove(ordered, id, dir)) return ordered;
  const i = ordered.findIndex((s) => s.id === id);
  const j = i + dir;
  const next = [...ordered];
  [next[i], next[j]] = [next[j], next[i]];
  return next.map((s, k) => ({ ...s, position: k }));
}

/** Adds a stage just before Won. */
export function addStage<T extends EditableStage>(stages: readonly T[], stage: T): T[] {
  const ordered = renumber(stages);
  const wonAt = ordered.findIndex((s) => band(s) >= 2);
  const at = wonAt < 0 ? ordered.length : wonAt;
  const next = [...ordered.slice(0, at), stage, ...ordered.slice(at)];
  return next.map((s, k) => ({ ...s, position: k }));
}

/** A colour the board isn't using yet, if there is one. */
export function nextColor(stages: readonly Pick<EditableStage, 'color'>[]): string {
  const used = new Set(stages.map((s) => s.color.toLowerCase()));
  return STAGE_COLORS.find((c) => !used.has(c)) ?? STAGE_COLORS[stages.length % STAGE_COLORS.length];
}

/** Trimmed, single-spaced, at most MAX_STAGE_NAME characters. */
export function cleanStageName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_STAGE_NAME);
}

/**
 * Where a deleted stage's cards go: the stage just before it, else
 * New. Never Won or Lost, which mean something.
 */
export function defaultTargetFor(stages: readonly EditableStage[], id: string): string | null {
  const ordered = orderStages(stages);
  const i = ordered.findIndex((s) => s.id === id);
  for (let j = i - 1; j >= 0; j--) {
    if (band(ordered[j]) <= 1) return ordered[j].id;
  }
  return ordered.find((s) => band(s) === 0)?.id ?? null;
}

/** Stages a deleted stage's cards may move to. */
export function moveTargets<T extends EditableStage>(stages: readonly T[], id: string): T[] {
  return orderStages(stages).filter((s) => s.id !== id && band(s) <= 1);
}

/**
 * What a column is called on screen: a built-in stage nobody renamed
 * shows in the coach's language, anything else as the coach wrote it.
 */
export function stageLabel(
  stage: Pick<EditableStage, 'stage_key' | 'name'>,
  translate: (key: EnquiryStageKey) => string,
): string {
  const key = stageKeyOf(stage);
  return key && hasDefaultName(stage) ? translate(key) : stage.name;
}
