import { describe, expect, it } from "vitest";

import { frameFromViewport, inboxShown } from "./use-visual-viewport-frame";

describe("frameFromViewport", () => {
  const page = { scale: 1, pageHeight: 844 };

  it("leaves the frame alone when the visible screen is the whole page (laptops, Android)", () => {
    expect(frameFromViewport({ ...page, height: 844, offsetTop: 0 })).toBeNull();
    // Rounding differences of under a pixel don't count.
    expect(frameFromViewport({ ...page, height: 843.4, offsetTop: 0 })).toBeNull();
  });

  it("follows the visible screen while an iPhone keyboard is open", () => {
    expect(frameFromViewport({ ...page, height: 500, offsetTop: 0 })).toEqual({ top: 0, height: 500 });
    expect(frameFromViewport({ ...page, height: 499.6, offsetTop: 120.3 })).toEqual({ top: 120, height: 500 });
  });

  it("follows a panned screen even at full height", () => {
    expect(frameFromViewport({ ...page, height: 844, offsetTop: 40 })).toEqual({ top: 40, height: 844 });
  });

  it("does nothing while pinch-zoomed", () => {
    expect(frameFromViewport({ height: 422, offsetTop: 100, scale: 2, pageHeight: 844 })).toBeNull();
  });

  it("does nothing with no usable numbers", () => {
    expect(frameFromViewport({ ...page, height: 0, offsetTop: 0 })).toBeNull();
    expect(frameFromViewport({ height: 500, offsetTop: 0, scale: 1, pageHeight: 0 })).toBeNull();
    expect(frameFromViewport({ ...page, height: Number.NaN, offsetTop: 0 })).toBeNull();
  });

  it("never puts the frame above the page", () => {
    expect(frameFromViewport({ ...page, height: 500, offsetTop: -12 })).toEqual({ top: 0, height: 500 });
  });
});

describe("inboxShown", () => {
  const child = (fill: boolean, visible?: boolean) => ({
    hasAttribute: (name: string) => fill && name === "data-app-fill",
    ...(visible === undefined ? {} : { checkVisibility: () => visible }),
  });
  const main = (...children: ReturnType<typeof child>[]) => ({ children } as unknown as HTMLElement);

  it("counts a full-height screen under <main> that is on screen", () => {
    expect(inboxShown(main(child(false), child(true, true)))).toBe(true);
    // Browsers without checkVisibility: present counts as shown.
    expect(inboxShown(main(child(true)))).toBe(true);
  });

  it("ignores a kept-alive inbox that is hidden, and screens that aren't full-height", () => {
    expect(inboxShown(main(child(true, false), child(false, true)))).toBe(false);
    expect(inboxShown(main(child(false, true)))).toBe(false);
    expect(inboxShown(null)).toBe(false);
  });
});
