import { describe, expect, it } from 'vitest';
import {
  dropTargetAt,
  idsByPosition,
  isNearBoard,
  isNoopDrop,
  moveId,
  placeOf,
  sameOrder,
  shownDropTarget,
  stepId,
  withOrder,
} from './stage-order';
import { saveStageOrder } from './reorder-stages';

const OPP = ['new', 'replied', 'call_booked', 'payment_pending', 'won', 'lost'];

describe('moveId', () => {
  it('puts New after Replied', () => {
    expect(moveId(OPP, 'new', { id: 'replied', side: 'after' })).toEqual([
      'replied', 'new', 'call_booked', 'payment_pending', 'won', 'lost',
    ]);
  });

  it('moves Lost to the front and Won to the end', () => {
    expect(moveId(OPP, 'lost', { id: 'new', side: 'before' })[0]).toBe('lost');
    expect(moveId(OPP, 'won', { id: 'lost', side: 'after' }).at(-1)).toBe('won');
  });

  it('leaves the order alone for itself or an unknown stage', () => {
    expect(moveId(OPP, 'new', { id: 'new', side: 'after' })).toEqual(OPP);
    expect(moveId(OPP, 'gone', { id: 'won', side: 'after' })).toEqual(OPP);
    expect(moveId(OPP, 'new', { id: 'gone', side: 'after' })).toEqual(OPP);
  });
});

describe('drops that change nothing', () => {
  it('knows the sides right next to the column itself', () => {
    expect(isNoopDrop(OPP, 'replied', { id: 'new', side: 'after' })).toBe(true);
    expect(isNoopDrop(OPP, 'replied', { id: 'call_booked', side: 'before' })).toBe(true);
    expect(isNoopDrop(OPP, 'replied', { id: 'call_booked', side: 'after' })).toBe(false);
    expect(isNoopDrop(OPP, 'replied', null)).toBe(true);
  });

  it('shows no drop line over the column itself or where nothing changes', () => {
    expect(shownDropTarget(OPP, 'new', { id: 'new', side: 'after' })).toBeNull();
    expect(shownDropTarget(OPP, 'new', { id: 'replied', side: 'before' })).toBeNull();
    expect(shownDropTarget(OPP, 'new', { id: 'replied', side: 'after' })).toEqual({ id: 'replied', side: 'after' });
  });
});

describe('dropTargetAt', () => {
  // Three 100px columns with 12px gaps.
  const cols = [
    { id: 'a', left: 0, right: 100 },
    { id: 'b', left: 112, right: 212 },
    { id: 'c', left: 224, right: 324 },
  ];

  it('picks the column under the pointer and the half it is in', () => {
    expect(dropTargetAt(130, cols)).toEqual({ id: 'b', side: 'before' });
    expect(dropTargetAt(200, cols)).toEqual({ id: 'b', side: 'after' });
  });

  it('uses the nearest column in a gap or past either end', () => {
    expect(dropTargetAt(104, cols)).toEqual({ id: 'a', side: 'after' });
    expect(dropTargetAt(110, cols)).toEqual({ id: 'b', side: 'before' });
    expect(dropTargetAt(-40, cols)).toEqual({ id: 'a', side: 'before' });
    expect(dropTargetAt(900, cols)).toEqual({ id: 'c', side: 'after' });
  });

  it('has nothing to say with no columns', () => {
    expect(dropTargetAt(10, [])).toBeNull();
  });
});

describe('keyboard steps and places', () => {
  it('steps one place and stops at either end', () => {
    expect(stepId(OPP, 'replied', -1).slice(0, 2)).toEqual(['replied', 'new']);
    expect(stepId(OPP, 'new', -1)).toEqual(OPP);
    expect(stepId(OPP, 'lost', 1)).toEqual(OPP);
  });

  it('says where a stage now sits', () => {
    expect(placeOf(OPP, 'new')).toEqual({ kind: 'first' });
    expect(placeOf(OPP, 'won')).toEqual({ kind: 'after', afterId: 'payment_pending' });
  });

  it('compares orders', () => {
    expect(sameOrder(OPP, [...OPP])).toBe(true);
    expect(sameOrder(OPP, stepId(OPP, 'won', -1))).toBe(false);
  });
});

describe('withOrder', () => {
  it('renumbers positions from the new order and keeps the other fields', () => {
    const stages = OPP.map((id, position) => ({ id, position, name: id.toUpperCase() }));
    const next = withOrder(stages, moveId(OPP, 'new', { id: 'replied', side: 'after' }));
    expect(next.map((s) => `${s.id}@${s.position}`)).toEqual([
      'replied@0', 'new@1', 'call_booked@2', 'payment_pending@3', 'won@4', 'lost@5',
    ]);
    expect(next[1].name).toBe('NEW');
    expect(idsByPosition([...next].reverse())).toEqual(next.map((s) => s.id));
  });
});

describe('saveStageOrder', () => {
  it('saves with one call and passes back an error', async () => {
    const calls: unknown[] = [];
    const ok = { rpc: async (...args: unknown[]) => (calls.push(args), { data: null, error: null }) };
    expect(await saveStageOrder(ok, 'board-1', ['b', 'a'])).toBeNull();
    expect(calls).toEqual([['reorder_pipeline_stages', { p_pipeline_id: 'board-1', p_stage_ids: ['b', 'a'] }]]);
    const failing = { rpc: async () => ({ data: null, error: { message: 'nope', code: '42501' } }) };
    expect(await saveStageOrder(failing, 'board-1', ['a'])).toMatchObject({ code: '42501' });
  });
});

describe('isNearBoard', () => {
  it('lets a column drop on the board and up to 80px above or below it', () => {
    expect(isNearBoard(300, 200, 600)).toBe(true);
    expect(isNearBoard(120, 200, 600)).toBe(true);
    expect(isNearBoard(680, 200, 600)).toBe(true);
  });

  it('cancels the drop further away', () => {
    expect(isNearBoard(119, 200, 600)).toBe(false);
    expect(isNearBoard(681, 200, 600)).toBe(false);
  });
});
