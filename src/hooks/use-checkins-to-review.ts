"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";
import { createLatestRequest } from "@/lib/latest-request";

/** Fired after a check-in is reviewed so the menu count updates at once. */
export const CHECKINS_CHANGED = "pushup:checkins-changed";

export function announceCheckinsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHECKINS_CHANGED));
}

/** The menu count reloads every two minutes while the app is in use. */
const COUNT_REFRESH = { everyMs: 120_000 };

/**
 * How many submitted check-ins wait for the coach's review. Shown as a
 * count on the Check-ins menu item; refreshed on every page change, right
 * after a review, and every two minutes while someone is using the app.
 * A tab left idle or hidden stops asking (owner's rule: no always-on
 * database); the next input starts it again (hooks/use-idle-refresh.ts).
 */
export function useCheckinsToReview(): number {
  const { accountId } = useAuth();
  const pathname = usePathname();
  // The count is kept with the account it was read for, so another
  // account's number never shows, even for a moment after a switch.
  const [state, setState] = useState<{ accountId: string; count: number } | null>(null);
  // Only the newest request lands: a slow reply that was asked for the
  // previous account (or before a newer refresh) is dropped.
  const [latest] = useState(createLatestRequest);

  const load = useCallback(async () => {
    if (!accountId) return;
    const isCurrent = latest.begin();
    const { count: n, error } = await createDataClient()
      .from("checkin_submissions")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("status", "submitted");
    if (!isCurrent() || error) return;
    setState({ accountId, count: n ?? 0 });
  }, [accountId, latest]);

  useEffect(() => {
    if (!accountId) return;
    // Fetches, then sets state when the data arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const onChange = () => void load();
    window.addEventListener(CHECKINS_CHANGED, onChange);
    return () => {
      window.removeEventListener(CHECKINS_CHANGED, onChange);
      // The account changed or the frame went away: replies still on
      // their way are for the old one.
      latest.invalidate();
    };
  }, [accountId, pathname, load, latest]);

  useIdleRefresh(!!accountId, load, COUNT_REFRESH);

  return state && state.accountId === accountId ? state.count : 0;
}
