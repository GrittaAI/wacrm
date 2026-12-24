"use client";

import { useSyncExternalStore } from "react";
import { Toaster } from "sonner";

import { useTheme } from "@/hooks/use-theme";
import { DEFAULT_MODE } from "@/lib/themes";
import { TOAST_BANNER_BOTTOM_VAR, TOAST_VIEW_TOP_VAR } from "@/components/layout/use-toasts-below-banners";

// Returns false during SSR and the first hydration render, true after —
// the sanctioned (warning-free, no setState-in-effect) way to diverge
// server vs client. Lets us match the server-rendered default on first
// paint, then adopt the real mode.
const noopSubscribe = () => () => {};
function useIsClient() {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * Toasts start under the app's top bar (56px tall, h-14): 16px under it
 * on a laptop, 8px on a phone. While a banner shows above the page
 * ("Notifications are blocked"), they start 8px under the banner
 * instead, so they never cover its buttons or its close (X). The shell
 * publishes the banner's bottom edge (use-toasts-below-banners.ts). While
 * an iPhone keyboard has the visible screen panned down, the top bar sits
 * that much lower (the app frame follows the visible screen), and so do
 * the toasts; the banner's edge already counts it.
 */
const belowBanners = (min: number) =>
  `max(calc(var(${TOAST_VIEW_TOP_VAR}, 0px) + ${min}px), calc(var(${TOAST_BANNER_BOTTOM_VAR}, 0px) + 8px))`;
const TOAST_OFFSET = { top: belowBanners(72), right: 24, bottom: 24, left: 24 };
const TOAST_MOBILE_OFFSET = { top: belowBanners(64), right: 16, bottom: 16, left: 16 };

/**
 * Toaster wrapper that tracks the active light/dark mode.
 *
 * Lives inside <ThemeProvider> (see layout.tsx) so it can read the
 * current mode and hand it to sonner. Colors are driven off the same
 * CSS tokens as the rest of the app, so a toast looks at home in
 * either mode without a second palette to maintain.
 *
 * The theme is gated behind `useIsClient`: the server renders
 * DEFAULT_MODE, so first client paint must too, otherwise a light-mode
 * user hydrates with a different sonner `theme` attribute than the
 * server emitted and React logs a hydration mismatch.
 */
export function ThemedToaster() {
  const { mode } = useTheme();
  const isClient = useIsClient();
  return (
    <Toaster
      theme={isClient ? mode : DEFAULT_MODE}
      position="top-right"
      // Below the app's top bar (header.tsx, h-14 = 56px) and any banner
      // above the page, so a toast never covers the theme button, the
      // user's name or a banner's close (X). Phones: toasts run full width.
      offset={TOAST_OFFSET}
      mobileOffset={TOAST_MOBILE_OFFSET}
      toastOptions={{
        style: {
          background: "var(--popover)",
          border: "1px solid var(--border)",
          color: "var(--popover-foreground)",
        },
      }}
    />
  );
}
