"use client";

import { useEffect, type RefObject } from "react";

/** The CSS variable the toaster reads (themed-toaster.tsx). */
export const TOAST_BANNER_BOTTOM_VAR = "--pushup-banners-bottom";
/**
 * Also read by the toaster: how far down the page the visible screen
 * starts (iPhone Safari pans it down for the keyboard; on the inbox the
 * app frame's top, --pushup-frame-top, follows it). Set only while > 0.
 */
export const TOAST_VIEW_TOP_VAR = "--pushup-toasts-view-top";

/**
 * Keeps toasts off the banners above the page ("Notifications are
 * blocked", the account alert), so a toast never covers a banner's
 * buttons or its close (X). While a banner shows, publishes where its
 * bottom edge is on screen; the toaster starts 8px under that, or under
 * the top bar if the banner has scrolled away. Cleared when no banner
 * shows. While an iPhone keyboard has the visible screen panned down,
 * toasts start that much lower too, so they land on screen, not above it
 * (both are recomputed when the visible screen moves or resizes, and when
 * the app frame follows it). See docs/DECISIONS.md.
 */
export function useToastsBelowBanners(
  mainRef: RefObject<HTMLElement | null>,
  bannersRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    const main = mainRef.current;
    const banners = bannersRef.current;
    if (!main || !banners) return;
    const root = document.documentElement;
    let frame = 0;
    // The value last written (0: none). Scrolling reads the banner's edge
    // on every frame, but the variable is only written when it moves, so
    // a scroll with the banner already gone (or the inbox, which doesn't
    // scroll <main>) restyles nothing.
    let written = -1;
    let writtenTop = -1;
    const vv = window.visualViewport;
    const frameEl = main.closest<HTMLElement>("[data-app-frame]");

    const update = () => {
      frame = 0;
      let bottom = 0;
      for (const el of Array.from(banners.children)) {
        bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
      }
      const next = bottom > 0 ? Math.round(bottom) : 0;
      if (next !== written) {
        written = next;
        if (next > 0) root.style.setProperty(TOAST_BANNER_BOTTOM_VAR, `${next}px`);
        else root.style.removeProperty(TOAST_BANNER_BOTTOM_VAR);
      }
      // Pinch zoom is left alone, as the app frame does.
      const top = vv && Math.abs(vv.scale - 1) <= 0.01 ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      if (top !== writtenTop) {
        writtenTop = top;
        if (top > 0) root.style.setProperty(TOAST_VIEW_TOP_VAR, `${top}px`);
        else root.style.removeProperty(TOAST_VIEW_TOP_VAR);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    // A banner appearing, closing or changing size.
    const resize = new ResizeObserver(schedule);
    resize.observe(banners);
    const mutations = new MutationObserver(schedule);
    mutations.observe(banners, { childList: true, subtree: true });
    // The page scrolling the banner up, and the window changing size.
    main.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // The visible screen moving or resizing (an iPhone keyboard), and the
    // app frame following it (its two CSS variables, a style change).
    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);
    const frameStyle = frameEl ? new MutationObserver(schedule) : null;
    if (frameEl) frameStyle?.observe(frameEl, { attributes: true, attributeFilter: ["style"] });

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      main.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      frameStyle?.disconnect();
      root.style.removeProperty(TOAST_BANNER_BOTTOM_VAR);
      root.style.removeProperty(TOAST_VIEW_TOP_VAR);
    };
  }, [mainRef, bannersRef, active]);
}
