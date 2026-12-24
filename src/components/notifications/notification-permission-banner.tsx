"use client";

import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { BellOff, BellRing, Loader2, Share, X } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useNotificationPermission } from "@/hooks/use-notification-permission";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import {
  isIosDevice,
  isStandaloneApp,
  requestNotificationPermission,
} from "@/lib/notifications/push-client";

const DISMISS_KEY = "pushup:notify-banner-dismissed";
const noop = () => () => {};

function readDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Asks for notification permission on every app open until it's given.
 * Notifications are always on (docs/DECISIONS.md), so the browser's
 * permission is the only thing that can stop them:
 *  - not asked yet, or the prompt was closed: "Turn on" asks.
 *  - blocked: how to allow it in the browser, and "Try again".
 *  - iPhone/iPad in Safari: notifications need the app on the Home
 *    Screen first, so it says how.
 * Hiding it lasts only for this visit; it comes back next time.
 * Viewers get no notifications, so they never see it.
 */
export function NotificationPermissionBanner() {
  const t = useTranslations("NotificationBanner");
  const { accountRole } = useAuth();
  const permission = useNotificationPermission();
  const iosBrowser = useSyncExternalStore(
    noop,
    () => isIosDevice() && !isStandaloneApp(),
    () => false,
  );
  const storedDismiss = useSyncExternalStore(noop, readDismissed, () => true);
  const [dismissed, setDismissed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [stillBlocked, setStillBlocked] = useState(false);
  // Counts the "Try again" answers, so the strip's "Still blocked" fades
  // in again on every tap, not only the first.
  const [tries, setTries] = useState(0);

  if (!accountRole || accountRole === "viewer") return null;
  if (permission === "granted" || dismissed || storedDismiss) return null;

  let mode: "ask" | "blocked" | "ios" | null = null;
  if (permission === "default") mode = "ask";
  else if (permission === "denied") mode = "blocked";
  else if (iosBrowser) mode = "ios";
  if (!mode) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // the state below still hides it
    }
    setDismissed(true);
  };

  const ask = async () => {
    setAsking(true);
    try {
      const result = await requestNotificationPermission();
      setStillBlocked(result === "denied");
      setTries((n) => n + 1);
    } finally {
      setAsking(false);
    }
  };

  const Icon = mode === "ios" ? Share : mode === "blocked" ? BellOff : BellRing;
  const ios = mode === "ios";

  // Above the inbox on a phone (fill-banner:, globals.css) it is one
  // compact strip so the chat keeps its room: the icon, a short title that
  // fits a 360px screen, the button and the close (X). The long how-to text
  // is hidden there (it shows on every other screen). On an iPhone in
  // Safari there is no button and the Add-to-Home-Screen steps are the
  // message, so the strip shows those steps (short wording, up to two
  // lines) instead of the title. After "Try again" with notifications
  // still blocked, the strip's short title turns into "Still blocked"
  // (fading in again on each tap), so the tap visibly answers; the long
  // "Still blocked" line is for the full banner. The strip's button may use
  // a shorter word (tryAgainShort: Portuguese "Repetir") so the title
  // keeps its room. `!` on the hiding classes: the
  // description's own `[&_p:not(:last-child)]:mb-4` is more specific.
  return (
    <Alert
      data-testid="notification-banner"
      data-mode={mode}
      className="mb-4 border-primary/30 bg-primary/5 pr-12 max-md:pr-14 fill-banner:mb-0 fill-banner:flex fill-banner:items-center fill-banner:gap-2 fill-banner:rounded-none fill-banner:border-x-0 fill-banner:border-t-0 fill-banner:py-1! fill-banner:pr-1! fill-banner:pl-3!"
    >
      <Icon className="text-primary fill-banner:shrink-0" />
      <AlertTitle
        data-testid="notification-banner-title"
        className={cn(
          "text-foreground fill-banner:min-w-0 fill-banner:flex-1 fill-banner:truncate",
          ios && "fill-banner:hidden!",
        )}
      >
        {mode === "ios" ? (
          t("iosTitle")
        ) : (
          <>
            <span className="fill-banner:hidden!">{t(`${mode}Title`)}</span>
            {mode === "blocked" && stillBlocked ? (
              <span
                key={tries}
                data-testid="notification-banner-still-blocked"
                className="hidden text-amber-700 night:text-amber-300 fill-banner:inline! fill-banner:animate-in fill-banner:fade-in fill-banner:duration-500"
              >
                {t("stillBlockedShort")}
              </span>
            ) : (
              <span className="hidden fill-banner:inline!">{t(`${mode}TitleShort`)}</span>
            )}
          </>
        )}
      </AlertTitle>
      <AlertDescription className="fill-banner:contents">
        <p
          data-testid="notification-banner-body"
          className={cn(
            ios
              ? "fill-banner:mb-0! fill-banner:min-w-0 fill-banner:flex-1 fill-banner:line-clamp-2 fill-banner:text-xs fill-banner:leading-4 fill-banner:text-foreground"
              : "fill-banner:hidden!",
          )}
        >
          {ios ? (
            <>
              <span className="fill-banner:hidden!">{t("iosBody")}</span>
              <span className="hidden fill-banner:inline!">{t("iosBodyShort")}</span>
            </>
          ) : (
            t(`${mode}Body`)
          )}
        </p>
        {mode === "blocked" && stillBlocked && (
          <p className="mt-1 text-xs text-amber-700 night:text-amber-300 fill-banner:hidden!">
            {t("stillBlocked")}
          </p>
        )}
        {!ios && (
          <div className="mt-2 flex flex-wrap gap-2 fill-banner:mt-0 fill-banner:shrink-0 fill-banner:flex-nowrap">
            <Button
              type="button"
              size="sm"
              onClick={() => void ask()}
              disabled={asking}
              data-testid="notification-banner-action"
            >
              {asking ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <BellRing className="size-4 fill-banner:hidden" />
              )}
              {mode === "ask" ? (
                t("turnOn")
              ) : (
                <>
                  <span className="fill-banner:hidden!">{t("tryAgain")}</span>
                  <span className="hidden fill-banner:inline!">{t("tryAgainShort")}</span>
                </>
              )}
            </Button>
          </div>
        )}
      </AlertDescription>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={dismiss}
        aria-label={t("dismiss")}
        className="absolute top-1.5 right-1.5 fill-banner:static fill-banner:shrink-0"
      >
        <X />
      </Button>
    </Alert>
  );
}
