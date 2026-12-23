"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Camera, MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createDataClient } from "@/lib/data/client";
import { progressMediaSrc } from "@/lib/coach-progress/timeline";
import { localParts, addDays } from "@/lib/coaching/zoned-time";
import { MEALS, type Meal } from "@/lib/coaching/types";
import { formatDay } from "./format";

interface FoodEntry {
  id: string;
  log_date: string;
  meal: Meal;
  storage_key: string;
  caption: string | null;
  taken_at: string;
}

const DAYS_SHOWN = 14;

export function FoodDiary({
  clientId,
  clientName,
  timeZone,
  enabled,
  canAct,
}: {
  clientId: string;
  clientName: string;
  timeZone: string;
  enabled: boolean;
  canAct: boolean;
}) {
  const t = useTranslations("Coaching.food");
  const tm = useTranslations("Coaching.meals");
  const locale = useLocale();
  const [entries, setEntries] = useState<FoodEntry[] | null>(null);
  const today = localParts(new Date(), timeZone).date;

  const load = useCallback(async () => {
    const { data } = await createDataClient()
      .from("food_log_entries")
      .select("id, log_date, meal, storage_key, caption, taken_at")
      .eq("client_id", clientId)
      .gte("log_date", addDays(today, -(DAYS_SHOWN - 1)))
      .order("taken_at", { ascending: true })
      .limit(500);
    setEntries((data ?? []) as FoodEntry[]);
  }, [clientId, today]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const days = useMemo(() => {
    const byDay = new Map<string, FoodEntry[]>();
    for (const e of entries ?? []) {
      const list = byDay.get(e.log_date) ?? [];
      list.push(e);
      byDay.set(e.log_date, list);
    }
    return [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [entries]);

  async function move(entry: FoodEntry, target: Meal | "progress") {
    const res = await fetch(`/api/coaching/food/${entry.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target === "progress" ? { progress: true } : { meal: target }),
    });
    if (!res.ok) {
      toast.error(t("moveFailed"));
      return;
    }
    toast.success(target === "progress" ? t("movedToProgress") : t("moved", { meal: tm(target) }));
    void load();
  }

  const dayLabel = (date: string) =>
    date === today ? t("today") : date === addDays(today, -1) ? t("yesterday") : formatDay(date, locale, false);
  const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone });

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{enabled ? t("intro", { name: clientName }) : t("off")}</p>
      {entries === null && <div className="h-40 skeleton-shimmer rounded-xl border border-border" aria-hidden />}
      {entries && days.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <Camera className="size-7 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        </div>
      )}
      {days.map(([date, list]) => (
        <section key={date} aria-label={dayLabel(date)} className="rounded-xl border border-border bg-card p-4">
          <header className="mb-3 flex items-baseline justify-between">
            <h3 className="text-sm font-semibold text-foreground">{dayLabel(date)}</h3>
            <span className="text-xs text-muted-foreground">{t("dayCount", { count: list.length })}</span>
          </header>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {MEALS.map((meal) => {
              const photos = list.filter((e) => e.meal === meal);
              if (meal === "other" && photos.length === 0) return null;
              return (
                <div key={meal} className="min-w-0">
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">{tm(meal)}</p>
                  {photos.length === 0 ? (
                    <div className="flex aspect-square items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground/70">—</div>
                  ) : (
                    <div className="space-y-2">
                      {photos.map((e) => {
                        const src = progressMediaSrc(e.storage_key);
                        const alt = t("photoAlt", { meal: tm(meal), time: clock(e.taken_at) });
                        return (
                          <figure key={e.id} className="group relative overflow-hidden rounded-lg border border-border bg-muted">
                            {src ? (
                              <a href={src} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={src} alt={alt} loading="lazy" className="aspect-square w-full object-cover" />
                              </a>
                            ) : (
                              <div className="aspect-square" />
                            )}
                            <figcaption className="flex items-center justify-between gap-1 px-2 py-1 text-[11px] text-muted-foreground">
                              <span className="truncate" title={e.caption ?? undefined}>
                                {clock(e.taken_at)}
                                {e.caption ? ` · ${e.caption}` : ""}
                              </span>
                              {canAct && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger
                                    aria-label={t("photoActions")}
                                    className="inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-background/80 max-md:size-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                  >
                                    <MoreHorizontal className="size-4" />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" className="w-48">
                                    <DropdownMenuGroup>
                                      <DropdownMenuLabel>{t("moveTo")}</DropdownMenuLabel>
                                      {MEALS.filter((m) => m !== e.meal).map((m) => (
                                        <DropdownMenuItem key={m} onClick={() => void move(e, m)}>
                                          {tm(m)}
                                        </DropdownMenuItem>
                                      ))}
                                    </DropdownMenuGroup>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={() => void move(e, "progress")}>{t("toProgress")}</DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </figcaption>
                          </figure>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
