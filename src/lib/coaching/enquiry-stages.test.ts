import { describe, expect, it } from 'vitest';
import {
  addStage,
  canMove,
  cleanStageName,
  defaultTargetFor,
  hasDefaultName,
  isLockedStage,
  moveStage,
  moveTargets,
  nextColor,
  orderStages,
  type EditableStage,
} from './enquiry-stages';

const seed = (): EditableStage[] =>
  (
    [
      ['new', 'New', 0],
      ['replied', 'Replied', 1],
      ['call_booked', 'Call booked', 2],
      ['payment_pending', 'Payment pending', 3],
      ['won', 'Won', 4],
      ['lost', 'Lost', 5],
    ] as const
  ).map(([key, name, position]) => ({ id: key, name, color: '#3b82f6', position, stage_key: key }));

const ids = (s: EditableStage[]) => orderStages(s).map((x) => x.id);

describe('enquiry stages', () => {
  it('keeps New first and Won, Lost last whatever the positions say', () => {
    const stages = seed();
    stages.find((s) => s.id === 'won')!.position = -5;
    stages.find((s) => s.id === 'new')!.position = 99;
    stages.push({ id: 'trial', name: 'Trial week', color: '#000', position: 100, stage_key: null });
    expect(ids(stages)).toEqual(['new', 'replied', 'call_booked', 'payment_pending', 'trial', 'won', 'lost']);
  });

  it('locks New, Won and Lost only', () => {
    const locked = seed().filter(isLockedStage).map((s) => s.id);
    expect(locked).toEqual(['new', 'won', 'lost']);
    expect(isLockedStage({ stage_key: null })).toBe(false);
  });

  it('adds a stage just before Won', () => {
    const next = addStage(seed(), { id: 'trial', name: 'Trial', color: '#000', position: 0, stage_key: null });
    expect(ids(next)).toEqual(['new', 'replied', 'call_booked', 'payment_pending', 'trial', 'won', 'lost']);
    expect(next.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('moves only middle stages, and never past New, Won or Lost', () => {
    const s = seed();
    expect(canMove(s, 'replied', -1)).toBe(false);
    expect(canMove(s, 'replied', 1)).toBe(true);
    expect(canMove(s, 'payment_pending', 1)).toBe(false);
    expect(canMove(s, 'new', 1)).toBe(false);
    expect(canMove(s, 'won', -1)).toBe(false);
    expect(ids(moveStage(s, 'call_booked', -1))).toEqual([
      'new', 'call_booked', 'replied', 'payment_pending', 'won', 'lost',
    ]);
    expect(ids(moveStage(s, 'replied', -1))).toEqual(ids(s));
  });

  it('sends a deleted stage\'s cards to the stage before it, never to Won or Lost', () => {
    const s = seed();
    expect(defaultTargetFor(s, 'call_booked')).toBe('replied');
    expect(defaultTargetFor(s, 'replied')).toBe('new');
    expect(moveTargets(s, 'call_booked').map((x) => x.id)).toEqual(['new', 'replied', 'payment_pending']);
  });

  it('knows a renamed built-in stage', () => {
    expect(hasDefaultName({ stage_key: 'new', name: 'New' })).toBe(true);
    expect(hasDefaultName({ stage_key: 'new', name: 'Fresh leads' })).toBe(false);
    expect(hasDefaultName({ stage_key: null, name: 'New' })).toBe(false);
  });

  it('cleans names and picks an unused colour', () => {
    expect(cleanStageName('  Trial   week ')).toBe('Trial week');
    expect(cleanStageName('x'.repeat(60))).toHaveLength(40);
    expect(nextColor([{ color: '#3B82F6' }])).toBe('#14b8a6');
  });
});

describe('stageLabel', () => {
  it('translates a built-in stage only while it keeps its default name', async () => {
    const { stageLabel } = await import('./enquiry-stages');
    const tr = (k: string) => `T:${k}`;
    expect(stageLabel({ stage_key: 'replied', name: 'Replied' }, tr)).toBe('T:replied');
    expect(stageLabel({ stage_key: 'replied', name: 'Talking' }, tr)).toBe('Talking');
    expect(stageLabel({ stage_key: null, name: 'Trial week' }, tr)).toBe('Trial week');
  });
});
