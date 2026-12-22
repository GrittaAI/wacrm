"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";

/**
 * How many submitted check-ins wait for the coach's review. Shown as a
 * count on the Check-ins menu item; refreshed on every page change and
 * every two minutes, which is plenty for a weekly rhythm.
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
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [accountId, pathname]);

  return count;
}
