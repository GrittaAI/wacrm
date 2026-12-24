import { describe, expect, it } from "vitest";
import { createIdleRefresh } from "./idle-refresh";

/** A fake clock and timer: `advance(ms)` runs every interval that falls due. */
function fakeTime() {
  let t = 0;
  let next = 1;
  const timers = new Map<number, { fn: () => void; ms: number; due: number }>();
  return {
    now: () => t,
    setInterval: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { fn, ms, due: t + ms });
      return id;
    },
    clearInterval: (id: unknown) => {
      timers.delete(id as number);
    },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        let soonest: [number, { fn: () => void; ms: number; due: number }] | null = null;
        for (const entry of timers) if (entry[1].due <= end && (!soonest || entry[1].due < soonest[1].due)) soonest = entry;
        if (!soonest) break;
        t = soonest[1].due;
        soonest[1].due += soonest[1].ms;
        soonest[1].fn();
      }
      t = end;
    },
    count: () => timers.size,
  };
}

function setup(visible = true) {
  const time = fakeTime();
  const state = { visible, loads: 0 };
  const refresh = createIdleRefresh(
    { reload: () => state.loads++, isVisible: () => state.visible, now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval },
    { everyMs: 60_000, idleAfterMs: 300_000, minGapMs: 5_000 },
  );
  return { time, state, refresh };
}

describe("createIdleRefresh", () => {
  it("reloads every minute while someone uses the page", () => {
    const { time, state, refresh } = setup();
    for (let i = 0; i < 10; i++) {
      time.advance(60_000);
      refresh.input();
    }
    expect(state.loads).toBe(10);
    expect(refresh.running()).toBe(true);
  });

  it("stops after five minutes with no input, and no timer is left", () => {
    const { time, state, refresh } = setup();
    time.advance(30 * 60_000);
    // Minutes 1-4 reload; minute 5 finds the page idle and stops.
    expect(state.loads).toBe(4);
    expect(refresh.running()).toBe(false);
    expect(time.count()).toBe(0);
  });

  it("starts again on the next input, with one reload at once", () => {
    const { time, state, refresh } = setup();
    time.advance(30 * 60_000);
    const before = state.loads;
    refresh.input();
    expect(state.loads).toBe(before + 1);
    refresh.input();
    refresh.input();
    expect(state.loads, "more input doesn't reload again").toBe(before + 1);
    expect(refresh.running()).toBe(true);
    time.advance(60_000);
    expect(state.loads).toBe(before + 2);
  });

  it("runs nothing while the tab is hidden, and reloads once when it comes back", () => {
    const { time, state, refresh } = setup();
    state.visible = false;
    refresh.visibilityChanged();
    expect(refresh.running()).toBe(false);
    time.advance(60 * 60_000);
    expect(state.loads).toBe(0);
    state.visible = true;
    refresh.visibilityChanged();
    // A tab switch also fires focus (input): still one reload.
    refresh.input();
    expect(state.loads).toBe(1);
    expect(refresh.running()).toBe(true);
  });

  it("doesn't reload twice when the tab comes back right after a reload", () => {
    const { time, state, refresh } = setup();
    time.advance(60_000);
    expect(state.loads).toBe(1);
    state.visible = false;
    refresh.visibilityChanged();
    time.advance(1_000);
    state.visible = true;
    refresh.visibilityChanged();
    expect(state.loads, "a reload a second ago is fresh enough").toBe(1);
    expect(refresh.running()).toBe(true);
  });

  it("starts nothing when the board opens in a hidden tab", () => {
    const { time, state, refresh } = setup(false);
    expect(refresh.running()).toBe(false);
    time.advance(10 * 60_000);
    expect(state.loads).toBe(0);
    refresh.input();
    expect(state.loads, "input in a hidden tab (rare) waits for the tab to show").toBe(0);
  });
});
