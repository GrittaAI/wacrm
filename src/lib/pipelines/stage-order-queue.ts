/**
 * Saving a board's column order when moves come quickly one after
 * another. Pure (no React), so it is tested on its own
 * (stage-order-queue.test.ts); use-stage-reorder.ts wraps it with the
 * toasts.
 *
 *   - Each move shows at once (`apply`), then its save waits for the one
 *     before it, so the saves reach the database in the order they were
 *     made and the board always ends on the last order shown.
 *   - If a save fails, the moves queued behind it are dropped (they were
 *     made on top of an order that never got saved) and the board goes
 *     back to the last order that was saved. The failure is always
 *     reported, even when newer moves were made since.
 *   - `guard` tells a background refresh of the board whether a move
 *     happened, or a save was still on its way, while it was loading, so
 *     a stale stage order it read never replaces what is on screen.
 */

import { idsByPosition, withOrder } from './stage-order';

export interface SaveError {
  message: string;
  code?: string | null;
}

/** Shared with the board's own refresh. */
export interface StageOrderGuard {
  /** Goes up whenever the order on screen changes or a save lands. */
  epoch: number;
  /** Saves still waiting or on their way. */
  busy: number;
}

export function newStageOrderGuard(): StageOrderGuard {
  return { epoch: 0, busy: 0 };
}

/**
 * Whether a refresh that started at `epochAtStart` may show the stage
 * order it loaded: nothing moved since, and no save is on its way.
 */
export function stageOrderUnchanged(guard: StageOrderGuard, epochAtStart: number): boolean {
  return guard.busy === 0 && guard.epoch === epochAtStart;
}

/**
 * The stages a refresh shows when the order on screen must stay (see
 * stageOrderUnchanged): the loaded rows (fresh names and colours) in
 * the order on screen, or the stages on screen as they are when a
 * stage was added or deleted meanwhile (the next refresh shows that).
 */
export function keepShownOrder<T extends { id: string; position: number }>(shown: readonly T[], loaded: readonly T[]): T[] {
  const ids = idsByPosition(shown);
  const same = ids.length === loaded.length && loaded.every((s) => ids.includes(s.id));
  return same ? withOrder(loaded, ids) : [...shown];
}

export type StageOrderOutcome =
  /** Saved. `latest`: no newer move or undo was made since. */
  | { status: 'saved'; latest: boolean }
  /** Not saved; the board was put back to `rolledBackTo`. */
  | { status: 'failed'; latest: boolean; error: SaveError; rolledBackTo: string[] }
  /** Dropped without saving, because a save before it failed. */
  | { status: 'skipped' };

export interface StageOrderQueueOptions {
  save: (ids: string[]) => Promise<SaveError | null>;
  apply: (ids: string[]) => void;
  guard: StageOrderGuard;
}

export interface StageOrderQueue {
  /**
   * Shows `ids` now and saves it after every earlier save. `before` is
   * the order on screen just before this move.
   */
  push(ids: string[], before: string[]): Promise<StageOrderOutcome>;
  /**
   * Resolves once every save queued so far has finished, or after
   * `timeoutMs` (default SETTLE_TIMEOUT_MS) if one never answers, so a
   * hung save can't keep Edit stages / Edit board shut for good.
   */
  settled(timeoutMs?: number): Promise<void>;
}

/** How long settled() waits for a save that doesn't answer. */
export const SETTLE_TIMEOUT_MS = 10_000;

export function createStageOrderQueue({ save, apply, guard }: StageOrderQueueOptions): StageOrderQueue {
  let tail: Promise<unknown> = Promise.resolve();
  // The last order known to be in the database.
  let lastGood: string[] | null = null;
  // Counts every move; a newer one makes an older one not `latest`.
  let seq = 0;
  // Goes up on each failure; moves queued before it are then dropped.
  let generation = 0;

  const show = (ids: string[]) => {
    guard.epoch++;
    apply(ids);
  };

  function push(ids: string[], before: string[]): Promise<StageOrderOutcome> {
    // Nothing on its way: what's on screen is what was last saved.
    if (guard.busy === 0) lastGood = [...before];
    const mine = ++seq;
    const myGeneration = generation;
    // Shown before counting the save as busy: if apply throws, nothing
    // was queued and busy must not stay up (refreshes would freeze).
    show(ids);
    guard.busy++;

    const run = async (): Promise<StageOrderOutcome> => {
      try {
        if (myGeneration !== generation) return { status: 'skipped' };
        let error: SaveError | null;
        try {
          error = await save(ids);
        } catch (e) {
          error = { message: e instanceof Error ? e.message : String(e) };
        }
        if (error) {
          generation++;
          const back = lastGood ?? [...before];
          show(back);
          return { status: 'failed', latest: mine === seq, error, rolledBackTo: back };
        }
        lastGood = [...ids];
        guard.epoch++;
        return { status: 'saved', latest: mine === seq };
      } finally {
        guard.busy--;
      }
    };

    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  }

  return {
    push,
    settled: (timeoutMs = SETTLE_TIMEOUT_MS) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      return Promise.race([tail.then(() => undefined), timeout]).finally(() => clearTimeout(timer));
    },
  };
}
