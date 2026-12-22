"use client";

import { useTranslations } from "next-intl";
import { Clock } from "lucide-react";
import { shortDuration, type WaitLevel } from "@/lib/coaching/enquiries";
import { cn } from "@/lib/utils";

const TONE: Record<Exclude<WaitLevel, "none">, string> = {
  fresh: "bg-sky-500/15 text-sky-600 night:text-sky-300",
  waiting: "bg-amber-500/15 text-amber-700 night:text-amber-300",
  overdue: "bg-red-500/15 text-red-600 night:text-red-300",
};

/** "5m", "3h", "2d": how long since someone wrote and got no answer. */
export function useDuration() {
  const t = useTranslations("Coaching.enquiries.wait");
  return (minutes: number) => {
    const d = shortDuration(minutes);
    return t(d.unit, { value: d.value });
  };
}

export function WaitBadge({ level, minutes }: { level: WaitLevel; minutes: number }) {
  const t = useTranslations("Coaching.enquiries");
  const duration = useDuration();
  if (level === "none") return null;
  const time = duration(minutes);
  return (
    <span
      title={t("waitingTitle", { time })}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
        TONE[level],
      )}
    >
      <Clock className="size-3" aria-hidden />
      {t("waiting", { time })}
    </span>
  );
}
