"use client";

import { useEffect, useState } from "react";
import { createDataClient } from "@/lib/data/client";

/**
 * The id of the account's Opportunity board (pipelines.is_enquiries), for
 * screens whose board list doesn't say which board it is. Only asks when
 * `enabled` (e.g. some board still carries a default name that would be
 * shown translated), so most screens make no extra call. null until known
 * or when there is no such board.
 */
export function useOpportunityBoardId(enabled: boolean): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const { data } = await createDataClient()
        .from("pipelines")
        .select("id")
        .eq("is_enquiries", true)
        .limit(1);
      if (cancelled) return;
      setId(((data as { id: string }[] | null) ?? [])[0]?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return id;
}
