import { describe, expect, it } from "vitest";
import { createLatestRequest } from "./latest-request";

describe("createLatestRequest", () => {
  it("keeps the newest request and drops older ones", () => {
    const latest = createLatestRequest();
    const first = latest.begin();
    const second = latest.begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });

  it("drops a request started before invalidate()", () => {
    const latest = createLatestRequest();
    const before = latest.begin();
    latest.invalidate();
    expect(before()).toBe(false);
    const after = latest.begin();
    expect(after()).toBe(true);
  });

  it("drops a slow reply for the previous account", async () => {
    const latest = createLatestRequest();
    let count = -1;
    const load = (n: number, ms: number) => {
      const isCurrent = latest.begin();
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          if (isCurrent()) count = n;
          resolve();
        }, ms),
      );
    };
    const slowOld = load(7, 20); // account A, slow
    latest.invalidate(); // account switched to B
    const fastNew = load(2, 1); // account B
    await Promise.all([slowOld, fastNew]);
    expect(count).toBe(2);
  });
});
