"use client";

import { useEffect, type RefObject } from "react";

/** Set on the app frame while it follows the visible screen. */
export const FRAME_TOP_VAR = "--pushup-frame-top";
export const FRAME_HEIGHT_VAR = "--pushup-frame-height";

export interface ViewportReading {
  /** visualViewport.height: the part of the page the person can see. */
  height: number;
  /** visualViewport.offsetTop: how far the browser panned that part down. */
  offsetTop: number;
  /** visualViewport.scale: 1 unless the person pinch-zoomed. */
  scale: number;
  /** The page's own (layout viewport) height, documentElement.clientHeight. */
  pageHeight: number;
}

/**
 * Where the app frame should sit, or null to leave it pinned to the whole
 * page (fixed inset-0). Not null only while the visible screen is smaller
 * than the page or panned down, as with an iPhone keyboard open; never
 * while pinch-zoomed (the person chose to zoom in, so the frame stays
 * put), and never on a laptop, where the two always match.
 */
export function frameFromViewport(v: ViewportReading): { top: number; height: number } | null {
  if (!(v.height > 0) || !(v.pageHeight > 0)) return null;
  if (Math.abs(v.scale - 1) > 0.01) return null;
  const top = Math.max(0, Math.round(v.offsetTop));
  const height = Math.round(v.height);
  // 1px of slack: browsers round the two heights differently.
  if (height >= v.pageHeight - 1 && top === 0) return null;
  return { top, height };
}

/**
 * Keeps the pinned app frame inside the part of the screen the person can
 * see while a phone keyboard is open, so the chat's composer sits right
 * above the keyboard and the top bar stays on screen.
 *
 * Android Chrome shrinks the page itself for the keyboard
 * (interactiveWidget "resizes-content" in layout.tsx), so there the
 * visible screen and the page stay the same size and this writes nothing.
 * iPhone Safari ignores that setting: the keyboard only shrinks the
 * visible screen and the browser pans it, so a frame pinned to the page
 * would run under the keyboard. While frameFromViewport says so, this sets
 * the frame's top and height (two CSS variables its classes read); once
 * the keyboard closes it removes them again.
 *
 * Cheap: one set of listeners for the frame's life, at most one reading
 * per animation frame, and a style write only when the numbers change.
 * Nothing here sets React state, so it never re-renders the app.
 * See docs/DECISIONS.md.
 */
export function useVisualViewportFrame(
  frameRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const frame = frameRef.current;
    if (!vv || !frame) return;
    let raf = 0;
    let last = "";

    const update = () => {
      raf = 0;
      const next = frameFromViewport({
        height: vv.height,
        offsetTop: vv.offsetTop,
        scale: vv.scale,
        pageHeight: document.documentElement.clientHeight || window.innerHeight,
      });
      const key = next ? `${next.top}|${next.height}` : "";
      if (key === last) return;
      last = key;
      if (next) {
        frame.style.setProperty(FRAME_TOP_VAR, `${next.top}px`);
        frame.style.setProperty(FRAME_HEIGHT_VAR, `${next.height}px`);
      } else {
        frame.style.removeProperty(FRAME_TOP_VAR);
        frame.style.removeProperty(FRAME_HEIGHT_VAR);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    update();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      frame.style.removeProperty(FRAME_TOP_VAR);
      frame.style.removeProperty(FRAME_HEIGHT_VAR);
    };
  }, [frameRef, active]);
}
