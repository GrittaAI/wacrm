import { describe, expect, it } from 'vitest';
import { endCardMove, mergeLoadedCards, newCardMoveGuard, startCardMove } from './card-move-guard';

const shown = [
  { id: 'a', stage_id: 's2', position: 5 },
  { id: 'b', stage_id: 's1', position: 1 },
];
const loaded = [
  { id: 'a', stage_id: 's1', position: 0 },
  { id: 'b', stage_id: 's1', position: 2 },
  { id: 'c', stage_id: 's1', position: 3 },
];

describe('mergeLoadedCards', () => {
  it('takes the reload as it is when nothing moved', () => {
    const g = newCardMoveGuard();
    expect(mergeLoadedCards(shown, loaded, g, g.epoch)).toEqual(loaded);
  });

  it('keeps a card moved after the reload set off', () => {
    const g = newCardMoveGuard();
    const epoch = g.epoch;
    startCardMove(g, 'a');
    endCardMove(g, 'a');
    const out = mergeLoadedCards(shown, loaded, g, epoch);
    expect(out[0]).toBe(shown[0]);
    expect(out.slice(1)).toEqual(loaded.slice(1));
  });

  it('keeps a card whose move is still saving, even one that started before the reload', () => {
    const g = newCardMoveGuard();
    startCardMove(g, 'a');
    const epoch = g.epoch;
    expect(mergeLoadedCards(shown, loaded, g, epoch)[0]).toBe(shown[0]);
    endCardMove(g, 'a');
    // Saved, and the next reload set off after it: the database has it.
    expect(mergeLoadedCards(shown, loaded, g, g.epoch)).toEqual(loaded);
  });

  it('counts two moves of one card', () => {
    const g = newCardMoveGuard();
    startCardMove(g, 'a');
    startCardMove(g, 'a');
    endCardMove(g, 'a');
    expect(g.saving.get('a')).toBe(1);
    endCardMove(g, 'a');
    expect(g.saving.size).toBe(0);
  });

  it('drops a card the reload did not find, and adds new ones', () => {
    const g = newCardMoveGuard();
    const epoch = g.epoch;
    startCardMove(g, 'b');
    const out = mergeLoadedCards([{ id: 'gone', stage_id: 's1', position: 1 }, ...shown], loaded, g, epoch);
    expect(out.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(out[0]).toBe(loaded[0]);
    expect(out[1]).toBe(shown[1]);
  });
});
