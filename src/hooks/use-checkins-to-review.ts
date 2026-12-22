"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";

/** Fired after a check-in is reviewed so the menu count updates at once. */
export const CHECKINS_CHANGED = "pushup:checkins-changed";

export function announceCheckinsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHECKINS_CHANGED));
}

/**
 * How many submitted check-ins wait for the coach's review. Shown as a
 * count on the Check-ins menu item; refreshed on every page change, right
 * after a review, and every two minutes.
 */
export function useCheckinsToReview(): number {
  const { accountId } = useAuth();
  const pathname = usePathname();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    const db = createDataClient();
    let cancelled = false;
    const load = async () => {
      const { count: n, error } = await db
        .from("checkin_submissions")
        .select("id", { count: "exact", head: true })
        .eq("account_id", accountId)
        .eq("status", "submitted");
      if (!cancelled && !error) setCount(n ?? 0);
    };
    void load();
    const timer = setInterval(load, 120_000);
    const onChange = () => void load();
    window.addEventListener(CHECKINS_CHANGED, onChange);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(CHECKINS_CHANGED, onChange);
    };
  }, [accountId, pathname]);

  return count;
}
