"use client";

import { useEffect, useRef } from "react";
import { createIdleRefresh, type IdleRefreshOptions } from "@/lib/boards/idle-refresh";

/** What counts as someone using the page. `focus` covers coming back from another window. */
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "touchstart", "wheel", "scroll", "focus"] as const;

/**
 * Reloads a board every minute while it is on screen and in use; stops
 * after five minutes with no input and while the tab is hidden; starts
 * again (with one reload) on the next input or when the tab comes back.
 * See lib/boards/idle-refresh.ts.
 */
export function useIdleRefresh(enabled: boolean, reload: () => unknown, opts?: IdleRefreshOptions) {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  });
  const everyMs = opts?.everyMs;
  const idleAfterMs = opts?.idleAfterMs;
  const minGapMs = opts?.minGapMs;

  useEffect(() => {
    if (!enabled) return;
    const refresh = createIdleRefresh(
      {
        reload: () => void reloadRef.current(),
        isVisible: () => document.visibilityState === "visible",
      },
      { everyMs, idleAfterMs, minGapMs },
    );
    const listen = { capture: true, passive: true } as const;
    for (const name of INPUT_EVENTS) window.addEventListener(name, refresh.input, listen);
    // The one listener for the tab coming back (focus only marks input,
    // so a tab switch, which fires both, reloads once).
    document.addEventListener("visibilitychange", refresh.visibilityChanged);
    return () => {
      refresh.stop();
      for (const name of INPUT_EVENTS) window.removeEventListener(name, refresh.input, listen);
      document.removeEventListener("visibilitychange", refresh.visibilityChanged);
    };
  }, [enabled, everyMs, idleAfterMs, minGapMs]);
}
