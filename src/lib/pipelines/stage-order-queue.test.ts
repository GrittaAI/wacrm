import { describe, expect, it, vi } from 'vitest';
import {
  createStageOrderQueue,
  keepShownOrder,
  newStageOrderGuard,
  SETTLE_TIMEOUT_MS,
  stageOrderUnchanged,
  type SaveError,
} from './stage-order-queue';

/** A save whose answer the test gives, one call at a time. */
function controlledSaves() {
  const calls: { ids: string[]; resolve: (e: SaveError | null) => void }[] = [];
  let db: string[] | null = null;
  const save = (ids: string[]) =>
    new Promise<SaveError | null>((resolve) => {
      calls.push({
        ids,
        resolve: (e) => {
          if (!e) db = ids;
          resolve(e);
        },
      });
    });
  return { calls, save, db: () => db };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const saves = controlledSaves();
  const shown: string[][] = [];
  const guard = newStageOrderGuard();
  const queue = createStageOrderQueue({ save: saves.save, apply: (ids) => shown.push(ids), guard });
  return { saves, shown, guard, queue, screen: () => shown[shown.length - 1] };
}

const A = ['a', 'b', 'c'];
const B = ['b', 'a', 'c'];
const C = ['b', 'c', 'a'];

describe('createStageOrderQueue', () => {
  it('shows each move at once but saves one at a time, in order', async () => {
    const { saves, queue, screen } = setup();
    const first = queue.push(B, A);
    const second = queue.push(C, B);
    expect(screen()).toEqual(C);
    await flush();
    // The second save waits for the first.
    expect(saves.calls.map((c) => c.ids)).toEqual([B]);
    saves.calls[0].resolve(null);
    await expect(first).resolves.toEqual({ status: 'saved', latest: false });
    await flush();
    expect(saves.calls.map((c) => c.ids)).toEqual([B, C]);
    saves.calls[1].resolve(null);
    await expect(second).resolves.toEqual({ status: 'saved', latest: true });
    expect(saves.db()).toEqual(C);
    expect(screen()).toEqual(C);
  });

  it('an undo queued behind a move still lands last', async () => {
    const { saves, queue, screen } = setup();
    const move = queue.push(B, A);
    const undo = queue.push(A, B);
    await flush();
    saves.calls[0].resolve(null);
    await move;
    await flush();
    saves.calls[1].resolve(null);
    await expect(undo).resolves.toEqual({ status: 'saved', latest: true });
    expect(saves.db()).toEqual(A);
    expect(screen()).toEqual(A);
  });

  it('a failed earlier save is reported, drops the moves behind it and goes back to the last saved order', async () => {
    const { saves, queue, screen } = setup();
    const first = queue.push(B, A);
    const second = queue.push(C, B);
    await flush();
    saves.calls[0].resolve({ message: 'offline' });
    await expect(first).resolves.toEqual({
      status: 'failed',
      latest: false,
      error: { message: 'offline' },
      rolledBackTo: A,
    });
    await expect(second).resolves.toEqual({ status: 'skipped' });
    // The second move was never sent: it was made on an order that wasn't saved.
    expect(saves.calls).toHaveLength(1);
    expect(screen()).toEqual(A);
  });

  it('a failed later save goes back to the order the earlier save stored', async () => {
    const { saves, queue, screen } = setup();
    const first = queue.push(B, A);
    const second = queue.push(C, B);
    await flush();
    saves.calls[0].resolve(null);
    await first;
    await flush();
    saves.calls[1].resolve({ message: 'nope', code: '22023' });
    await expect(second).resolves.toMatchObject({ status: 'failed', latest: true, rolledBackTo: B });
    expect(screen()).toEqual(B);
  });

  it('a save that throws counts as a failure', async () => {
    const guard = newStageOrderGuard();
    const shown: string[][] = [];
    const queue = createStageOrderQueue({
      save: () => Promise.reject(new Error('network')),
      apply: (ids) => shown.push(ids),
      guard,
    });
    await expect(queue.push(B, A)).resolves.toMatchObject({ status: 'failed', rolledBackTo: A });
    expect(shown[shown.length - 1]).toEqual(A);
    expect(guard.busy).toBe(0);
  });

  it('moves after a failure are saved again', async () => {
    const { saves, queue } = setup();
    const first = queue.push(B, A);
    await flush();
    saves.calls[0].resolve({ message: 'offline' });
    await first;
    const again = queue.push(B, A);
    await flush();
    saves.calls[1].resolve(null);
    await expect(again).resolves.toEqual({ status: 'saved', latest: true });
    expect(saves.db()).toEqual(B);
  });

  it('settled waits for every queued save', async () => {
    const { saves, queue } = setup();
    void queue.push(B, A);
    void queue.push(C, B);
    let done = false;
    void queue.settled().then(() => (done = true));
    await flush();
    saves.calls[0].resolve(null);
    await flush();
    expect(done).toBe(false);
    saves.calls[1].resolve(null);
    await flush();
    expect(done).toBe(true);
  });

  it('settled gives up waiting on a save that never answers', async () => {
    vi.useFakeTimers();
    try {
      const { queue } = setup();
      void queue.push(B, A);
      let done = false;
      void queue.settled().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settled takes its own timeout', async () => {
    vi.useFakeTimers();
    try {
      const { queue } = setup();
      void queue.push(B, A);
      let done = false;
      void queue.settled(50).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(50);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an apply that throws leaves nothing busy', () => {
    const guard = newStageOrderGuard();
    const queue = createStageOrderQueue({
      save: () => Promise.resolve(null),
      apply: () => {
        throw new Error('render');
      },
      guard,
    });
    expect(() => queue.push(B, A)).toThrow('render');
    expect(guard.busy).toBe(0);
    expect(stageOrderUnchanged(guard, guard.epoch)).toBe(true);
  });
});

describe('the refresh guard', () => {
  it('a move during a refresh keeps the order on screen', () => {
    const { guard, queue } = setup();
    const atStart = guard.epoch;
    void queue.push(B, A);
    expect(stageOrderUnchanged(guard, atStart)).toBe(false);
  });

  it('a refresh that starts while a save is on its way keeps the order on screen', async () => {
    const { saves, guard, queue } = setup();
    void queue.push(B, A);
    const atStart = guard.epoch;
    expect(stageOrderUnchanged(guard, atStart)).toBe(false);
    await flush();
    saves.calls[0].resolve(null);
    await queue.settled();
    // The save landed after the refresh started: what it read may be older.
    expect(stageOrderUnchanged(guard, atStart)).toBe(false);
    expect(stageOrderUnchanged(guard, guard.epoch)).toBe(true);
  });

  it('a quiet refresh shows what it loaded', () => {
    const guard = newStageOrderGuard();
    expect(stageOrderUnchanged(guard, guard.epoch)).toBe(true);
  });
});

describe('keepShownOrder', () => {
  const stage = (id: string, position: number, name = id) => ({ id, position, name });

  it('keeps the order on screen with the loaded names', () => {
    const shown = [stage('b', 0), stage('a', 1), stage('c', 2)];
    const loaded = [stage('a', 0, 'A!'), stage('b', 1), stage('c', 2)];
    expect(keepShownOrder(shown, loaded)).toEqual([stage('b', 0), stage('a', 1, 'A!'), stage('c', 2)]);
  });

  it('keeps the stages on screen when one was added or deleted meanwhile', () => {
    const shown = [stage('b', 0), stage('a', 1)];
    const loaded = [stage('a', 0), stage('b', 1), stage('c', 2)];
    expect(keepShownOrder(shown, loaded)).toEqual(shown);
  });
});
