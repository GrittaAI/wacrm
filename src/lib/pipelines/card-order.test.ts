import { describe, expect, it } from 'vitest';
import {
  CARD_GAP,
  applyCardMove,
  columnsOf,
  compareCards,
  moveFromDrop,
  moveInColumns,
  neighboursOf,
  positionBetween,
  renumber,
  sortCards,
  keyboardStep,
  stageOf,
  type OrderedCard,
} from './card-order';

const card = (id: string, stage_id: string, position: number | null, created_at = '2026-12-01T00:00:00Z'): OrderedCard => ({
  id,
  stage_id,
  position,
  created_at,
});

const order = (cards: OrderedCard[], stage: string) =>
  sortCards(cards.filter((c) => c.stage_id === stage)).map((c) => c.id);

describe('positionBetween', () => {
  it('puts the first card of an empty stage at 0', () => {
    expect(positionBetween(null, null)).toBe(0);
  });
  it('goes one gap above the top card', () => {
    expect(positionBetween(null, 1024)).toBe(0);
    expect(positionBetween(undefined, -500)).toBe(-500 - CARD_GAP);
  });
  it('goes one gap below the bottom card', () => {
    expect(positionBetween(3072, null)).toBe(3072 + CARD_GAP);
  });
  it('takes the midpoint between two cards', () => {
    expect(positionBetween(1024, 2048)).toBe(1536);
    expect(positionBetween(-1, 1)).toBe(0);
  });
  it('gives up when the two are too close, equal or out of order', () => {
    expect(positionBetween(1, 1 + 1e-7)).toBeNull();
    expect(positionBetween(5, 5)).toBeNull();
    expect(positionBetween(6, 5)).toBeNull();
  });
  it('treats a non-number as a missing neighbour', () => {
    expect(positionBetween(Number.NaN, 2048)).toBe(1024);
  });
  it('survives many drops into the same gap before giving up', () => {
    let lo = 1024;
    const hi = 2048;
    let n = 0;
    for (;;) {
      const p = positionBetween(lo, hi);
      if (p === null) break;
      lo = p;
      n++;
    }
    expect(n).toBeGreaterThan(25);
  });
});

describe('renumber', () => {
  it('spreads cards a gap apart, in the order given', () => {
    expect([...renumber(['c', 'a', 'b'])]).toEqual([
      ['c', 1024],
      ['a', 2048],
      ['b', 3072],
    ]);
  });
});

describe('compareCards / sortCards', () => {
  it('orders by place, then newest first, then id, with unplaced cards last', () => {
    const cards = [
      card('z', 's', null),
      card('b', 's', 10, '2026-12-01T00:00:00Z'),
      card('a', 's', 10, '2026-12-01T00:00:00Z'),
      card('new', 's', 10, '2026-12-05T00:00:00Z'),
      card('top', 's', -3),
    ];
    expect(sortCards(cards).map((c) => c.id)).toEqual(['top', 'new', 'a', 'b', 'z']);
    expect(compareCards(cards[1], cards[1])).toBe(0);
  });
  it('does not change the list it is given', () => {
    const cards = [card('b', 's', 2), card('a', 's', 1)];
    sortCards(cards);
    expect(cards.map((c) => c.id)).toEqual(['b', 'a']);
  });
});

describe('columns', () => {
  const cards = [card('a', 's1', 2), card('b', 's1', 1), card('c', 's2', 1)];
  it('groups ids by stage, top to bottom, keeping empty stages', () => {
    expect(columnsOf(cards, ['s1', 's2', 's3'])).toEqual({ s1: ['b', 'a'], s2: ['c'], s3: [] });
  });
  it('finds the stage of a card', () => {
    const cols = columnsOf(cards);
    expect(stageOf(cols, 'c')).toBe('s2');
    expect(stageOf(cols, 'nope')).toBeNull();
  });
  it('moves a card within and between stages', () => {
    const cols = columnsOf(cards, ['s1', 's2']);
    expect(moveInColumns(cols, 'a', 's1', 0)).toEqual({ s1: ['a', 'b'], s2: ['c'] });
    expect(moveInColumns(cols, 'b', 's2', 1)).toEqual({ s1: ['a'], s2: ['c', 'b'] });
    expect(moveInColumns(cols, 'b', 's2')).toEqual({ s1: ['a'], s2: ['c', 'b'] });
    expect(moveInColumns(cols, 'b', 's2', 99)).toEqual({ s1: ['a'], s2: ['c', 'b'] });
    expect(moveInColumns(cols, 'b', 's2', -4)).toEqual({ s1: ['a'], s2: ['b', 'c'] });
    expect(cols).toEqual({ s1: ['b', 'a'], s2: ['c'] });
  });
  it('names the cards on either side', () => {
    expect(neighboursOf(['a', 'b', 'c'], 'b')).toEqual({ beforeId: 'a', afterId: 'c' });
    expect(neighboursOf(['a', 'b'], 'a')).toEqual({ beforeId: null, afterId: 'b' });
    expect(neighboursOf(['a'], 'x')).toEqual({ beforeId: null, afterId: null });
  });
});

describe('moveFromDrop', () => {
  const before = { s1: ['a', 'b', 'c'], s2: ['d'] };
  it('is nothing when the card ends where it started', () => {
    expect(moveFromDrop(before, before, 'b')).toBeNull();
  });
  it('names the new neighbours inside a stage', () => {
    expect(moveFromDrop(before, moveInColumns(before, 'c', 's1', 0), 'c')).toEqual({
      dealId: 'c',
      fromStageId: 's1',
      toStageId: 's1',
      beforeId: null,
      afterId: 'a',
    });
  });
  it('names the new stage and neighbours across stages', () => {
    expect(moveFromDrop(before, moveInColumns(before, 'a', 's2', 1), 'a')).toEqual({
      dealId: 'a',
      fromStageId: 's1',
      toStageId: 's2',
      beforeId: 'd',
      afterId: null,
    });
  });
  it('is nothing for a card it cannot find', () => {
    expect(moveFromDrop(before, before, 'x')).toBeNull();
  });
});

describe('applyCardMove (what the screen shows until the save answers)', () => {
  const cards = [
    card('a', 's1', 1024),
    card('b', 's1', 2048),
    card('c', 's1', 3072),
    card('d', 's2', 1024),
  ];

  it('reorders inside a stage, changing only the moved card', () => {
    const out = applyCardMove(cards, { dealId: 'c', fromStageId: 's1', toStageId: 's1', beforeId: 'a', afterId: 'b' });
    expect(order(out, 's1')).toEqual(['a', 'c', 'b']);
    expect(out.find((c) => c.id === 'c')?.position).toBe(1536);
    expect(out.filter((c, i) => c !== cards[i]).map((c) => c.id)).toEqual(['c']);
  });

  it('moves to the top and to the bottom', () => {
    const top = applyCardMove(cards, { dealId: 'c', fromStageId: 's1', toStageId: 's1', beforeId: null, afterId: 'a' });
    expect(order(top, 's1')).toEqual(['c', 'a', 'b']);
    expect(top.find((c) => c.id === 'c')?.position).toBe(0);
    const bottom = applyCardMove(cards, { dealId: 'a', fromStageId: 's1', toStageId: 's1', beforeId: 'c', afterId: null });
    expect(order(bottom, 's1')).toEqual(['b', 'c', 'a']);
    expect(bottom.find((c) => c.id === 'a')?.position).toBe(3072 + CARD_GAP);
  });

  it('moves into another stage at the drop spot', () => {
    const above = applyCardMove(cards, { dealId: 'b', fromStageId: 's1', toStageId: 's2', beforeId: null, afterId: 'd' });
    expect(order(above, 's2')).toEqual(['b', 'd']);
    expect(order(above, 's1')).toEqual(['a', 'c']);
    const below = applyCardMove(cards, { dealId: 'b', fromStageId: 's1', toStageId: 's2', beforeId: 'd', afterId: null });
    expect(order(below, 's2')).toEqual(['d', 'b']);
  });

  it('moves into an empty stage', () => {
    const out = applyCardMove(cards, { dealId: 'a', fromStageId: 's1', toStageId: 's3', beforeId: null, afterId: null });
    expect(out.find((c) => c.id === 'a')).toMatchObject({ stage_id: 's3', position: 0 });
  });

  it('falls back to the card below when the card above has gone, as the database does', () => {
    const out = applyCardMove(cards, { dealId: 'c', fromStageId: 's1', toStageId: 's1', beforeId: 'gone', afterId: 'b' });
    expect(order(out, 's1')).toEqual(['a', 'c', 'b']);
  });

  it('goes to the top when neither neighbour is still there', () => {
    const out = applyCardMove(cards, { dealId: 'c', fromStageId: 's1', toStageId: 's1', beforeId: null, afterId: 'gone' });
    expect(order(out, 's1')).toEqual(['c', 'a', 'b']);
  });

  it('renumbers the stage when the neighbours are too close to split', () => {
    const tight = [card('a', 's', 1), card('b', 's', 1 + 1e-7), card('x', 'o', 5)];
    const out = applyCardMove(tight, { dealId: 'x', fromStageId: 'o', toStageId: 's', beforeId: 'a', afterId: 'b' });
    expect(order(out, 's')).toEqual(['a', 'x', 'b']);
    expect(out.map((c) => c.position)).toEqual([1024, 2048, 1536]);
  });

  it('splits two cards that share a place', () => {
    const tied = [card('a', 's', 7, '2026-12-02T00:00:00Z'), card('b', 's', 7, '2026-12-01T00:00:00Z'), card('x', 'o', 1)];
    const out = applyCardMove(tied, { dealId: 'x', fromStageId: 'o', toStageId: 's', beforeId: 'a', afterId: 'b' });
    expect(order(out, 's')).toEqual(['a', 'x', 'b']);
  });

  it('leaves the list alone for an unknown card', () => {
    const out = applyCardMove(cards, { dealId: 'nope', fromStageId: 's1', toStageId: 's2', beforeId: null, afterId: null });
    expect(out).toEqual(cards);
  });
});

describe('keyboardStep (arrow keys on a picked-up card)', () => {
  const cols = { due: ['a', 'b', 'c'], reminded: ['x', 'y'], renewed: [] as string[] };
  const stages = ['due', 'reminded', 'renewed'];
  // Every card 100px tall, rows at 0, 100, 200 in every stage.
  const middles: Record<string, number> = { a: 50, b: 150, c: 250, x: 50, y: 150 };
  const middleOf = (id: string) => middles[id] ?? null;

  it('up and down stay inside the stage, one place at a time', () => {
    expect(keyboardStep(cols, stages, 'c', 'c', 'up', middleOf, 250)).toEqual({ kind: 'place', overId: 'b', dir: 'up' });
    // Already over b (moved up once): up again takes a's place.
    expect(keyboardStep(cols, stages, 'c', 'b', 'up', middleOf, 150)).toEqual({ kind: 'place', overId: 'a', dir: 'up' });
    // Over b, down: back to its own place.
    expect(keyboardStep(cols, stages, 'c', 'b', 'down', middleOf, 150)).toEqual({ kind: 'place', overId: 'c', dir: 'down' });
    expect(keyboardStep(cols, stages, 'a', 'a', 'down', middleOf, 50)).toEqual({ kind: 'place', overId: 'b', dir: 'down' });
  });

  it('up on the top card and down on the bottom card do nothing (never another stage)', () => {
    expect(keyboardStep(cols, stages, 'a', 'a', 'up', middleOf, 50)).toBeNull();
    expect(keyboardStep(cols, stages, 'c', 'c', 'down', middleOf, 250)).toBeNull();
    // Over the stage's own drop area: still judged from the card's own place.
    expect(keyboardStep(cols, stages, 'a', 'due', 'up', middleOf, 50)).toBeNull();
  });

  it('right goes into the next stage at the nearest place, not the top', () => {
    // From the middle row: below x (row 1), above y (row 2).
    expect(keyboardStep(cols, stages, 'b', 'b', 'right', middleOf, 150)).toEqual({
      kind: 'stage',
      stageId: 'reminded',
      index: 1,
      beforeCardId: 'y',
      lastCardId: 'y',
    });
    // From the bottom row: below both.
    expect(keyboardStep(cols, stages, 'c', 'c', 'right', middleOf, 250)).toEqual({
      kind: 'stage',
      stageId: 'reminded',
      index: 2,
      beforeCardId: null,
      lastCardId: 'y',
    });
    // From the top row: at the top.
    expect(keyboardStep(cols, stages, 'a', 'a', 'right', middleOf, 50)).toMatchObject({ stageId: 'reminded', index: 0, beforeCardId: 'x' });
  });

  it('left and right follow the board order and stop at its ends', () => {
    expect(keyboardStep(cols, stages, 'x', 'x', 'left', middleOf, 50)).toMatchObject({ kind: 'stage', stageId: 'due', index: 0 });
    expect(keyboardStep(cols, stages, 'a', 'a', 'left', middleOf, 50)).toBeNull();
    const moved = { ...cols, reminded: [], renewed: ['x', 'y'] };
    expect(keyboardStep(moved, stages, 'x', 'x', 'right', middleOf, 50)).toBeNull();
    // Into an empty stage.
    expect(keyboardStep(cols, stages, 'y', 'y', 'right', middleOf, 150)).toEqual({
      kind: 'stage',
      stageId: 'renewed',
      index: 0,
      beforeCardId: null,
      lastCardId: null,
    });
  });

  it('a card not on the board goes nowhere', () => {
    expect(keyboardStep(cols, stages, 'zzz', null, 'up', middleOf, 0)).toBeNull();
  });
});
