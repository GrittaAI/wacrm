/**
 * When an open board reloads its cards to pick up teammates' changes.
 *
 * Every `everyMs` while the tab is visible and someone is using the page;
 * after `idleAfterMs` with no input (pointer, key, touch, wheel or
 * scroll) the reloads stop, so a board left open on a screen nobody
 * touches doesn't keep the database awake (owner's rule: no always-on
 * database). The first input after that, or the tab coming back into
 * view, starts them again with one reload at once. While the tab is
 * hidden nothing runs.
 *
 * Pure apart from the clock and timers it is given, so it is tested on
 * its own (idle-refresh.test.ts); hooks/use-idle-refresh.ts wires it to
 * the page's events.
 */

/** Reload every minute while in use. */
export const BOARD_REFRESH_MS = 60_000;
/** Stop after five minutes with no input. */
export const BOARD_IDLE_AFTER_MS = 5 * 60_000;
/** Two wake-ups this close together (a tab switch fires more than one event) reload once. */
export const BOARD_RELOAD_MIN_GAP_MS = 5_000;

export interface IdleRefreshDeps {
  reload: () => void;
  isVisible: () => boolean;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
}

export interface IdleRefreshOptions {
  everyMs?: number;
  idleAfterMs?: number;
  minGapMs?: number;
}

export interface IdleRefresh {
  /** Someone used the page (or the window got the focus back). */
  input: () => void;
  /** The tab was shown or hidden. */
  visibilityChanged: () => void;
  /** Whether reloads are scheduled now. */
  running: () => boolean;
  stop: () => void;
}

/** Starts the reloads (the first one comes after `everyMs`: the board has just loaded). */
export function createIdleRefresh(deps: IdleRefreshDeps, opts: IdleRefreshOptions = {}): IdleRefresh {
  const everyMs = opts.everyMs ?? BOARD_REFRESH_MS;
  const idleAfterMs = opts.idleAfterMs ?? BOARD_IDLE_AFTER_MS;
  const minGapMs = opts.minGapMs ?? BOARD_RELOAD_MIN_GAP_MS;
  const now = deps.now ?? Date.now;
  const every = deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
  const clear = deps.clearInterval ?? ((id: unknown) => globalThis.clearInterval(id as ReturnType<typeof setInterval>));

  let lastInput = now();
  let lastLoad = now();
  let timer: unknown = null;

  const load = () => {
    lastLoad = now();
    deps.reload();
  };
  const halt = () => {
    if (timer !== null) clear(timer);
    timer = null;
  };
  const tick = () => {
    if (!deps.isVisible()) {
      halt();
      return;
    }
    if (now() - lastInput >= idleAfterMs) {
      // Nobody is using the page: stop until someone does.
      halt();
      return;
    }
    load();
  };
  const start = () => {
    if (timer === null) timer = every(tick, everyMs);
  };
  const wake = () => {
    lastInput = now();
    if (timer !== null || !deps.isVisible()) return;
    start();
    if (now() - lastLoad >= minGapMs) load();
  };

  if (deps.isVisible()) start();

  return {
    input: wake,
    visibilityChanged: () => {
      if (deps.isVisible()) wake();
      else halt();
    },
    running: () => timer !== null,
    stop: halt,
  };
}
