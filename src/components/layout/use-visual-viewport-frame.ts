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

/** A field the person is typing in: what an open keyboard is for. */
function isTypingTarget(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image", "hidden"].includes(el.type);
  }
  return false;
}

/**
 * Whether a full-height screen (the inbox) is on screen right under
 * `main`: present AND visible. Today a screen that is left is unmounted,
 * but a kept-alive screen (e.g. Next's cacheComponents, which hides the
 * screens it keeps) would stay in the page, hidden; it must not count.
 */
export function inboxShown(main: HTMLElement | null): boolean {
  if (!main) return false;
  for (const el of Array.from(main.children)) {
    if (!el.hasAttribute("data-app-fill")) continue;
    if (el.checkVisibility?.() ?? true) return true;
  }
  return false;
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
 * Only on a full-height screen (the inbox, [data-app-fill] under <main>):
 * there nothing scrolls but the chat, so the frame has to move for the
 * composer to be seen. Every other screen scrolls inside <main>, and
 * Safari's own panning already brings the focused field into view; moving
 * the frame there as well could hide that field, so the frame stays
 * pinned to the whole page (fixed inset-0, as before). <main>'s children
 * are watched (not their insides), so going to or from the inbox applies
 * or removes the frame straight away.
 *
 * When the frame goes back to the whole page while the person is typing
 * in a field on another screen, that field is scrolled back into view
 * (nearest edge). Not on the inbox: there the frame itself keeps the
 * composer on screen, and a scrollIntoView could shift an
 * overflow-hidden wrapper out of place.
 *
 * Cheap: one set of listeners for the frame's life, at most one reading
 * per animation frame, and a style write only when the numbers change.
 * Nothing here sets React state, so it never re-renders the app.
 * See docs/DECISIONS.md.
 */
export function useVisualViewportFrame(
  frameRef: RefObject<HTMLElement | null>,
  mainRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const frame = frameRef.current;
    if (!vv || !frame) return;
    const main = mainRef.current ?? frame.querySelector("main");
    let raf = 0;
    let focusRaf = 0;
    let last = "";

    const update = () => {
      raf = 0;
      const onInbox = inboxShown(main);
      const next = onInbox
        ? frameFromViewport({
            height: vv.height,
            offsetTop: vv.offsetTop,
            scale: vv.scale,
            pageHeight: document.documentElement.clientHeight || window.innerHeight,
          })
        : null;
      const key = next ? `${next.top}|${next.height}` : "";
      if (key === last) return;
      const sizeChanged = key.split("|")[1] !== last.split("|")[1];
      last = key;
      if (next) {
        frame.style.setProperty(FRAME_TOP_VAR, `${next.top}px`);
        frame.style.setProperty(FRAME_HEIGHT_VAR, `${next.height}px`);
      } else {
        frame.style.removeProperty(FRAME_TOP_VAR);
        frame.style.removeProperty(FRAME_HEIGHT_VAR);
      }
      const focused = document.activeElement;
      if (sizeChanged && !onInbox && isTypingTarget(focused) && frame.contains(focused)) {
        if (focusRaf) cancelAnimationFrame(focusRaf);
        focusRaf = requestAnimationFrame(() => {
          focusRaf = 0;
          if (document.activeElement === focused) focused.scrollIntoView({ block: "nearest" });
        });
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    update();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    // Going to or from the inbox swaps <main>'s child.
    const screens = main ? new MutationObserver(schedule) : null;
    if (main) screens!.observe(main, { childList: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (focusRaf) cancelAnimationFrame(focusRaf);
      screens?.disconnect();
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      frame.style.removeProperty(FRAME_TOP_VAR);
      frame.style.removeProperty(FRAME_HEIGHT_VAR);
    };
  }, [frameRef, mainRef, active]);
}
