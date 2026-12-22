"use client";

import { useTranslations } from "next-intl";
import type { CheckinDisplay } from "@/lib/coaching/schedule";
import type { ClientStatus } from "@/lib/coaching/types";
import { cn } from "@/lib/utils";

export const STATUS_TONE: Record<ClientStatus, string> = {
  waiting: "bg-amber-500/15 text-amber-700 night:text-amber-300",
  at_risk: "bg-red-500/15 text-red-600 night:text-red-300",
  missed: "bg-orange-500/15 text-orange-700 night:text-orange-300",
  ending_soon: "bg-violet-500/15 text-violet-700 night:text-violet-300",
  new: "bg-sky-500/15 text-sky-700 night:text-sky-300",
  on_track: "bg-emerald-500/15 text-emerald-700 night:text-emerald-300",
  paused: "bg-muted text-muted-foreground",
  ended: "bg-muted text-muted-foreground",
};

const DOT: Record<ClientStatus, string> = {
  waiting: "bg-amber-500",
  at_risk: "bg-red-500",
  missed: "bg-orange-500",
  ending_soon: "bg-violet-500",
  new: "bg-sky-500",
  on_track: "bg-emerald-500",
  paused: "bg-muted-foreground/60",
  ended: "bg-muted-foreground/40",
};

export function StatusBadge({ status, className }: { status: ClientStatus; className?: string }) {
  const t = useTranslations("Coaching.status");
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        STATUS_TONE[status],
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[status])} />
      {t(status)}
    </span>
  );
}

const CHECKIN_TONE: Record<CheckinDisplay, string> = {
  reviewed: "bg-emerald-500",
  submitted: "bg-amber-500",
  open: "border border-dashed border-muted-foreground/60 bg-transparent",
  missed: "bg-red-500/80",
};

/** The last few weeks as dots, oldest on the left. */
export function CheckinStrip({
  checkins,
  max = 6,
}: {
  checkins: readonly { week: number; state: CheckinDisplay }[];
  max?: number;
}) {
  const t = useTranslations("Coaching");
  const shown = checkins.slice(0, max).reverse();
  if (shown.length === 0) return <span className="text-xs text-muted-foreground">{t("clients.none")}</span>;
  return (
    <ul className="flex items-center gap-1">
      {shown.map((c) => {
        const label = t("clients.weekCell", { week: c.week, state: t(`checkinState.${c.state}`) });
        return (
          <li key={c.week} title={label} aria-label={label} className={cn("size-2.5 rounded-full", CHECKIN_TONE[c.state])} />
        );
      })}
    </ul>
  );
}
