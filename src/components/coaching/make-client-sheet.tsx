"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCoachingSettings } from "@/hooks/use-coaching-settings";
import { endDateFor, isIsoDate } from "@/lib/coaching/dates";
import { localParts } from "@/lib/coaching/zoned-time";

export const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary";

export interface MakeClientContact {
  id: string;
  name: string | null;
  phone: string | null;
}

interface MakeClientSheetProps {
  contact: MakeClientContact | null;
  dealId?: string | null;
  onOpenChange: (open: boolean) => void;
  /** Called after the client is made, with its id. */
  onDone: (clientId: string) => void;
  /** When set, shows "Only mark as won" for a dropped Won card. */
  onMarkWonOnly?: () => Promise<void> | void;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export function formatLongDate(date: string, locale: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function MakeClientSheet({
  contact,
  dealId,
  onOpenChange,
  onDone,
  onMarkWonOnly,
}: MakeClientSheetProps) {
  const t = useTranslations("Coaching.makeClient");
  const tc = useTranslations("Coaching.common");
  const tw = useTranslations("Coaching.weekdays");
  const locale = useLocale();
  const router = useRouter();
  const { settings, loaded } = useCoachingSettings();
  // Keep showing the last contact while the sheet slides closed, so the
  // title and the WhatsApp switch don't flash "no number" on the way out.
  const [shown, setShown] = useState(contact);
  if (contact && contact !== shown) setShown(contact);
  const name = shown?.name?.trim() || shown?.phone || "";

  const defaultWelcome = useMemo(
    () =>
      t("defaultWelcome", {
        first_name: "{first_name}",
        coach_name: "{coach_name}",
        day: "{day}",
        time: "{time}",
      }),
    [t],
  );

  const [packageName, setPackageName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [weeks, setWeeks] = useState("12");
  const [weekday, setWeekday] = useState(0);
  const [time, setTime] = useState("09:00");
  const [goal, setGoal] = useState("");
  const [startWeight, setStartWeight] = useState("");
  const [goalWeight, setGoalWeight] = useState("");
  const [welcome, setWelcome] = useState(defaultWelcome);
  const [sendWelcome, setSendWelcome] = useState(true);
  const [saving, setSaving] = useState(false);

  // Fresh form each time it opens, with the account's check-in day.
  const contactId = contact?.id ?? null;
  const contactPhone = contact?.phone ?? null;
  const { timezone, checkinWeekday, checkinTime } = settings;
  useEffect(() => {
    if (!contactId || !loaded) return;
    setPackageName("");
    setStartDate(localParts(new Date(), timezone).date);
    setWeeks("12");
    setWeekday(checkinWeekday);
    setTime(checkinTime);
    setGoal("");
    setStartWeight("");
    setGoalWeight("");
    setWelcome(defaultWelcome);
    setSendWelcome(!!contactPhone);
    // Only when a different contact opens or the settings themselves change,
    // not on every refetch, so what the coach typed is never wiped.
  }, [contactId, contactPhone, loaded, timezone, checkinWeekday, checkinTime, defaultWelcome]);

  const weeksNumber = Number(weeks);
  const endsOn =
    isIsoDate(startDate) && Number.isInteger(weeksNumber) && weeksNumber >= 1 && weeksNumber <= 104
      ? endDateFor(startDate, weeksNumber)
      : null;
  const canSubmit = !!packageName.trim() && !!endsOn && /^\d{2}:\d{2}/.test(time) && !saving;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!contact || !canSubmit) return;
    setSaving(true);
    try {
      const res = await fetch("/api/coaching/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactId: contact.id,
          dealId: dealId ?? null,
          packageName: packageName.trim(),
          startDate,
          lengthWeeks: weeksNumber,
          checkinWeekday: weekday,
          checkinTime: time.slice(0, 5),
          goal: goal.trim() || null,
          startWeightKg: startWeight || null,
          goalWeightKg: goalWeight || null,
          welcomeMessage: welcome.trim() || null,
          sendWelcome: sendWelcome && !!contact.phone,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body?.code === "already_client") toast.error(t("alreadyClient", { name }));
        else if (body?.code === "invalid") toast.error(t("invalid"));
        else toast.error(t("failed"));
        return;
      }
      const clientId = body.clientId as string;
      toast.success(t("done", { name }), {
        action: { label: tc("viewClient"), onClick: () => router.push(`/clients/${clientId}`) },
      });
      if (body.welcome === "sent") toast.success(t("welcomeSent"));
      if (body.welcome === "failed") toast.warning(t("welcomeFailed"));
      onDone(clientId);
    } catch {
      toast.error(t("failed"));
    } finally {
      setSaving(false);
    }
  }

  async function markWonOnly() {
    if (!onMarkWonOnly) return;
    setSaving(true);
    try {
      await onMarkWonOnly();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={contact !== null} onOpenChange={(open) => !saving && onOpenChange(open)}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto border-border bg-popover p-0 text-popover-foreground sm:max-w-lg"
      >
        <SheetHeader className="border-b border-border p-5">
          <SheetTitle>{t("title", { name })}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>
        <form onSubmit={submit} className="space-y-6 p-5">
          <fieldset className="space-y-3">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("package")}
            </legend>
            <div className="space-y-1.5">
              <Label htmlFor="mc-package">{t("packageName")}</Label>
              <Input
                id="mc-package"
                value={packageName}
                maxLength={120}
                required
                autoFocus
                placeholder={t("packagePlaceholder")}
                onChange={(e) => setPackageName(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="mc-start">{t("startDate")}</Label>
                <Input id="mc-start" type="date" value={startDate} required onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mc-weeks">{t("weeks")}</Label>
                <Input
                  id="mc-weeks"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={104}
                  value={weeks}
                  required
                  onChange={(e) => setWeeks(e.target.value)}
                />
              </div>
            </div>
            {endsOn && (
              <p className="text-xs text-muted-foreground">{t("endsOn", { date: formatLongDate(endsOn, locale) })}</p>
            )}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("checkins")}
            </legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="mc-day">{t("checkinDay")}</Label>
                <select id="mc-day" className={SELECT_CLASS} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                  {WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {tw(String(d))}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mc-time">{t("checkinTime")}</Label>
                <Input id="mc-time" type="time" value={time} required onChange={(e) => setTime(e.target.value)} />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("goals")}
            </legend>
            <div className="space-y-1.5">
              <Label htmlFor="mc-goal">{t("goal")}</Label>
              <Input id="mc-goal" value={goal} maxLength={500} placeholder={t("goalPlaceholder")} onChange={(e) => setGoal(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="mc-sw">{t("startWeight")}</Label>
                <Input id="mc-sw" type="number" inputMode="decimal" step="0.1" min={1} max={999} value={startWeight} onChange={(e) => setStartWeight(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mc-gw">{t("goalWeight")}</Label>
                <Input id="mc-gw" type="number" inputMode="decimal" step="0.1" min={1} max={999} value={goalWeight} onChange={(e) => setGoalWeight(e.target.value)} />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("welcome")}
            </legend>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
              <Label htmlFor="mc-send" className="text-sm font-normal">
                {t("sendWelcome")}
              </Label>
              <Switch
                id="mc-send"
                checked={sendWelcome}
                disabled={!shown?.phone}
                onCheckedChange={(v) => setSendWelcome(!!v)}
              />
            </div>
            {!shown?.phone && <p className="text-xs text-muted-foreground">{t("noPhone")}</p>}
            {sendWelcome && (
              <>
                <Textarea
                  aria-label={t("welcome")}
                  rows={5}
                  maxLength={2000}
                  value={welcome}
                  onChange={(e) => setWelcome(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("welcomeHint")}</p>
              </>
            )}
          </fieldset>

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            {onMarkWonOnly ? (
              <Button type="button" variant="ghost" disabled={saving} onClick={markWonOnly}>
                {t("markWonOnly")}
              </Button>
            ) : (
              <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
                {tc("cancel")}
              </Button>
            )}
            <Button type="submit" disabled={!canSubmit}>
              {saving ? tc("saving") : t("submit")}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
