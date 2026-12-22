"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ClientRow } from "@/lib/coaching/client-list";

/** "Sun, 27 Dec, 9:00 AM" in the client's own time zone. */
export function formatWhen(at: Date, locale: string, timeZone: string) {
  return at.toLocaleString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

/** A YYYY-MM-DD date as "27 Dec 2026". */
export function formatDay(date: string, locale: string, withYear = true) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** Signed kg change, "−1.8" or "+0.4". */
export function signedKg(change: number, locale: string) {
  const n = Math.abs(change).toLocaleString(locale, { maximumFractionDigits: 1 });
  if (change === 0) return n;
  return `${change < 0 ? "−" : "+"}${n}`;
}

/** The line under a client's status that says why. */
export function useReasonText() {
  const t = useTranslations("Coaching.reasons");
  const locale = useLocale();
  return (row: Pick<ClientRow, "reason" | "lastClientActivityAt" | "client">, now: Date) => {
    if (row.reason === "quiet") {
      const since = row.lastClientActivityAt ?? `${row.client.start_date}T00:00:00Z`;
      const days = Math.max(1, Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000));
      return t("quiet", { days });
    }
    if (row.reason === "ending_soon") return t("ending_soon", { date: formatDay(row.client.end_date, locale, false) });
    return t(row.reason);
  };
}
