"use client";

import { useEffect, type RefObject } from "react";

/** The CSS variable the toaster reads (themed-toaster.tsx). */
export const TOAST_BANNER_BOTTOM_VAR = "--pushup-banners-bottom";

/**
 * Keeps toasts off the banners above the page ("Notifications are
 * blocked", the account alert), so a toast never covers a banner's
 * buttons or its close (X). While a banner shows, publishes where its
 * bottom edge is on screen; the toaster starts 8px under that, or under
 * the top bar if the banner has scrolled away. Cleared when no banner
 * shows. See docs/DECISIONS.md.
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

    const update = () => {
      frame = 0;
      let bottom = 0;
      for (const el of Array.from(banners.children)) {
        bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
      }
      const next = bottom > 0 ? Math.round(bottom) : 0;
      if (next === written) return;
      written = next;
      if (next > 0) root.style.setProperty(TOAST_BANNER_BOTTOM_VAR, `${next}px`);
      else root.style.removeProperty(TOAST_BANNER_BOTTOM_VAR);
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

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      main.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      root.style.removeProperty(TOAST_BANNER_BOTTOM_VAR);
    };
  }, [mainRef, bannersRef, active]);
}
