"use client";

import { useCallback, useEffect, useState } from "react";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import {
  COACHING_SETTINGS_COLUMNS,
  resolveCoachingSettings,
} from "@/lib/coaching/settings";
import type { CoachingSettings, CoachingSettingsRow } from "@/lib/coaching/types";

/** The account's coaching settings, with defaults for anything unset. */
export function useCoachingSettings() {
  const { accountId } = useAuth();
  const [settings, setSettings] = useState<CoachingSettings>(() =>
    resolveCoachingSettings(null),
  );
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    if (!accountId) return;
    const { data } = await createDataClient()
      .from("coach_progress_settings")
      .select(COACHING_SETTINGS_COLUMNS)
      .eq("account_id", accountId)
      .maybeSingle();
    setSettings(resolveCoachingSettings(data as CoachingSettingsRow | null));
    setLoaded(true);
  }, [accountId]);

  useEffect(() => {
    // Loads from the server; state is set after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return { settings, loaded, reload };
}
