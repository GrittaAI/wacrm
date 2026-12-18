"use client";

import { useEffect, useRef, useState } from "react";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { unreadCountChange } from "@/lib/notifications/unread-count";
import { useRealtimeTopic } from "@/lib/realtime/use-realtime-topic";

/**
 * Count of unread notifications for the current user. Used by the
 * sidebar to surface a badge on the Notifications nav entry.
 */
export function useUnreadNotifications(): number {
  const { accountId } = useAuth();
  const [count, setCount] = useState(0);

  // Refetches the count; set by the effect below for the realtime
  // handler's "refetch" case.
  const reloadRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!accountId) return;
    const supabase = createDataClient();
    let cancelled = false;

    const loadCount = async () => {
      // head:true skips fetching rows — we only need the `count`
      // supabase-js returns alongside the (empty) response body.
      const { count: unreadCount, error } = await supabase
        .from("notifications")
        .select("*", { count: "exact", head: true })
        .eq("account_id", accountId)
        .is("read_at", null);
      if (cancelled || error) return;
      setCount(unreadCount ?? 0);
    };

    void loadCount();
    reloadRef.current = () => void loadCount();

    return () => {
      cancelled = true;
      reloadRef.current = null;
    };
  }, [accountId]);

  // The `notifications` topic only carries the caller's own rows; the
  // account check in unreadCountChange drops another account's.
  useRealtimeTopic(
    "notifications",
    (event) => {
      if (!accountId) return;
      const change = unreadCountChange(event, accountId);
      if (change.kind === "refetch") {
        reloadRef.current?.();
      } else if (change.delta !== 0) {
        setCount((n) => Math.max(0, n + change.delta));
      }
    },
    { enabled: !!accountId },
  );

  return accountId ? count : 0;
}
