/**
 * Keeps a card move on screen while the board reloads. A board reloads
 * its cards now and then (every minute while it shows, and when the
 * window comes back), and a reload that set off before a move, or that
 * read the cards while the move was still saving, would put the card
 * back where it was. Pure, so it is tested on its own.
 */

export interface CardMoveGuard {
  /** Goes up on every move, so a reload knows whether one happened since it set off. */
  epoch: number;
  /** Each moved card: the epoch of its latest move. */
  moved: Map<string, number>;
  /** Each card with a move still saving: how many. */
  saving: Map<string, number>;
}

export function newCardMoveGuard(): CardMoveGuard {
  return { epoch: 0, moved: new Map(), saving: new Map() };
}

/** A move of `id` starts (call before showing it). */
export function startCardMove(guard: CardMoveGuard, id: string): void {
  guard.epoch++;
  guard.moved.set(id, guard.epoch);
  guard.saving.set(id, (guard.saving.get(id) ?? 0) + 1);
}

/** The save of a move of `id` answered (saved or not). */
export function endCardMove(guard: CardMoveGuard, id: string): void {
  const left = (guard.saving.get(id) ?? 0) - 1;
  if (left > 0) guard.saving.set(id, left);
  else guard.saving.delete(id);
}

/**
 * The cards a reload that set off at `epochAtStart` should show: what it
 * loaded, except that a card moved since it set off, or still saving a
 * move, stays as the screen has it. A card the reload didn't find has
 * gone (deleted, or closed long ago) and goes from the screen too.
 */
export function mergeLoadedCards<T extends { id: string }>(
  current: readonly T[],
  loaded: readonly T[],
  guard: CardMoveGuard,
  epochAtStart: number,
): T[] {
  if (guard.epoch === epochAtStart && guard.saving.size === 0) return [...loaded];
  const shown = new Map(current.map((c) => [c.id, c]));
  return loaded.map((c) => {
    const keep = (guard.moved.get(c.id) ?? -1) > epochAtStart || guard.saving.has(c.id);
    return keep ? (shown.get(c.id) ?? c) : c;
  });
}
