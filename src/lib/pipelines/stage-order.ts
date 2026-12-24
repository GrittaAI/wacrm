/**
 * Moving a stage column on a board: the new left-to-right order of the
 * stages, where a drop lands, and what to tell the coach afterwards.
 * Pure, so it is tested on its own (stage-order.test.ts); the board
 * components and the save call use it.
 */

export type DropSide = 'before' | 'after';

export interface DropTarget {
  /** The stage the dragged column will sit next to. */
  id: string;
  side: DropSide;
}

/** A column's left and right edge on screen, in px. */
export interface ColumnSpan {
  id: string;
  left: number;
  right: number;
}

/** `ids` with `id` taken out and put just before or after `targetId`. */
export function moveId(ids: readonly string[], id: string, target: DropTarget): string[] {
  if (id === target.id || !ids.includes(id) || !ids.includes(target.id)) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const at = rest.indexOf(target.id) + (target.side === 'after' ? 1 : 0);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Whether two orders are the same. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Whether dropping `id` at `target` would leave the order as it is. */
export function isNoopDrop(ids: readonly string[], id: string, target: DropTarget | null): boolean {
  return !target || sameOrder(moveId(ids, id, target), ids);
}

/**
 * Where a column dragged with the pointer at `x` would land: next to the
 * column under the pointer (or the nearest one when the pointer is in a
 * gap or past either end), on the side of that column's middle the
 * pointer is on. Only the left-right position matters here; a drop
 * well above or below the board is cancelled by isNearBoard.
 */
export function dropTargetAt(x: number, columns: readonly ColumnSpan[]): DropTarget | null {
  if (!columns.length) return null;
  let best = columns[0];
  let bestDistance = Infinity;
  for (const c of columns) {
    const distance = x < c.left ? c.left - x : x > c.right ? x - c.right : 0;
    if (distance < bestDistance) {
      best = c;
      bestDistance = distance;
    }
  }
  const middle = (best.left + best.right) / 2;
  return { id: best.id, side: x < middle ? 'before' : 'after' };
}

/** How far above or below the board (px) a column can still be dropped. */
export const BOARD_DROP_SLACK = 80;

/**
 * Whether a pointer at `y` is on the board, or close enough above or
 * below it, for a dragged column to be dropped. Further away, letting
 * go puts the column back.
 */
export function isNearBoard(y: number, top: number, bottom: number, slack = BOARD_DROP_SLACK): boolean {
  return y >= top - slack && y <= bottom + slack;
}

/**
 * The drop target to show for a drag: none while the pointer is over
 * the dragged column itself or the drop would change nothing.
 */
export function shownDropTarget(
  ids: readonly string[],
  id: string,
  target: DropTarget | null,
): DropTarget | null {
  if (!target || target.id === id || isNoopDrop(ids, id, target)) return null;
  return target;
}

/** `ids` with `id` moved one place left (-1) or right (+1); unchanged at either end. */
export function stepId(ids: readonly string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return [...ids];
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Where `id` sits in `ids`: first, or after which stage. */
export type Place = { kind: 'first' } | { kind: 'after'; afterId: string };

export function placeOf(ids: readonly string[], id: string): Place {
  const i = ids.indexOf(id);
  return i <= 0 ? { kind: 'first' } : { kind: 'after', afterId: ids[i - 1] };
}

/**
 * The stages in the new order with positions 0..n-1. A stage missing
 * from `ids` keeps its place after the listed ones (it shouldn't
 * happen: the order always lists every stage).
 */
export function withOrder<T extends { id: string; position: number }>(stages: readonly T[], ids: readonly string[]): T[] {
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [...stages]
    .sort((a, b) => (rank.get(a.id) ?? ids.length + a.position) - (rank.get(b.id) ?? ids.length + b.position))
    .map((s, i) => (s.position === i ? s : { ...s, position: i }));
}

/** Stage ids left to right, by position. */
export function idsByPosition(stages: readonly { id: string; position: number }[]): string[] {
  return [...stages].sort((a, b) => a.position - b.position).map((s) => s.id);
}
