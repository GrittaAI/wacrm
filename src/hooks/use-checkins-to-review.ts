"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";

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
  const [count, setCount] = useState(0);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { count: n, error } = await createDataClient()
      .from("checkin_submissions")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("status", "submitted");
    if (!error) setCount(n ?? 0);
  }, [accountId]);

  useEffect(() => {
    if (!accountId) return;
    // Fetches, then sets state when the data arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const onChange = () => void load();
    window.addEventListener(CHECKINS_CHANGED, onChange);
    return () => window.removeEventListener(CHECKINS_CHANGED, onChange);
  }, [accountId, pathname, load]);

  useIdleRefresh(!!accountId, load, COUNT_REFRESH);

  return count;
}
