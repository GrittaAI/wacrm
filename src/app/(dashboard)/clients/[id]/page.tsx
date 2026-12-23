"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowLeft, ChevronDown, ClipboardCheck, Link2, MessageCircle, MoreHorizontal, Pause, Play, Send, Square } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { createDataClient } from "@/lib/data/client";
import { useCan } from "@/hooks/use-can";
import { useCoachingSettings } from "@/hooks/use-coaching-settings";
import { loadClientRows } from "@/lib/coaching/load-client-rows";
import type { ClientRow } from "@/lib/coaching/client-list";
import { checkinDisplayState, totalCheckins } from "@/lib/coaching/schedule";
import type { CheckinAnswers, CheckinState } from "@/lib/coaching/types";
import { StatusBadge } from "@/components/coaching/status-badge";
import { formatDay, formatWhen, signedKg, useReasonText } from "@/components/coaching/format";
import { CheckinReview, type ReviewSubmission } from "@/components/coaching/checkin-review";
import { FoodDiary } from "@/components/coaching/food-diary";
import { ProgressPhotos, type ProgressWeek } from "@/components/coaching/progress-photos";
import { cn } from "@/lib/utils";

type Tab = "overview" | "checkins" | "food" | "progress";
const TABS: Tab[] = ["overview", "checkins", "food", "progress"];

interface SubRow {
  id: string;
  week_number: number;
  due_at: string;
  status: CheckinState;
  questions: ReviewSubmission["questions"];
  answers: CheckinAnswers | null;
  photos: ReviewSubmission["photos"] | null;
  client_note: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  feedback: string | null;
}

const num = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export default function ClientProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("Coaching.profile");
  const tc = useTranslations("Coaching.common");
  const tw = useTranslations("Coaching.weekdays");
  const tch = useTranslations("Coaching.checkins");
  const tState = useTranslations("Coaching.checkinState");
  const locale = useLocale();
  const reasonText = useReasonText();
  const canAct = useCan("send-messages");
  const { settings, loaded } = useCoachingSettings();

  const [row, setRow] = useState<ClientRow | null | undefined>(undefined);
  const [subs, setSubs] = useState<SubRow[]>([]);
  const [tab, setTab] = useState<Tab>("overview");
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    if (!loaded) return;
    const db = createDataClient();
    const at = new Date();
    try {
      const [rows, subRes] = await Promise.all([
        loadClientRows(db, settings, at, { clientId: id }),
        db
          .from("checkin_submissions")
          .select("id, week_number, due_at, status, questions, answers, photos, client_note, submitted_at, reviewed_at, feedback")
          .eq("client_id", id)
          .lte("due_at", at.toISOString())
          .order("week_number", { ascending: false })
          .limit(200),
      ]);
      setNow(at);
      setRow(rows[0] ?? null);
      setSubs((subRes.data ?? []) as SubRow[]);
    } catch {
      setRow(null);
    }
  }, [id, loaded, settings]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
     
    void load();
  }, [load]);

  const timeZone = row?.client.timezone || settings.timezone;

  const weights = useMemo(
    () =>
      subs
        .filter((s) => s.status !== "open" && num(s.answers?.weight) !== null)
        .map((s) => ({ week: s.week_number, kg: num(s.answers?.weight) as number }))
        .sort((a, b) => a.week - b.week),
    [subs],
  );

  const progressWeeks: ProgressWeek[] = useMemo(
    () =>
      subs
        .filter((s) => s.submitted_at && (s.photos?.length ?? 0) > 0)
        .map((s) => ({
          id: s.id,
          week: s.week_number,
          submittedAt: s.submitted_at as string,
          weightKg: num(s.answers?.weight),
          photos: s.photos ?? [],
        }))
        .sort((a, b) => b.week - a.week),
    [subs],
  );

  const reviewItems: ReviewSubmission[] = useMemo(() => {
    if (!row) return [];
    return subs.map((s) => ({
      id: s.id,
      clientId: row.client.id,
      clientName: row.name,
      conversationId: row.conversationId,
      week: s.week_number,
      lengthWeeks: row.client.length_weeks,
      state: checkinDisplayState(s, now, settings.missedAfterHours),
      dueAt: s.due_at,
      submittedAt: s.submitted_at,
      reviewedAt: s.reviewed_at,
      questions: s.questions ?? [],
      answers: s.answers ?? {},
      photos: s.photos ?? [],
      clientNote: s.client_note,
      feedback: s.feedback,
    }));
  }, [row, subs, now, settings.missedAfterHours]);

  async function sendCheckin(send: boolean) {
    setSending(true);
    try {
      const res = await fetch(`/api/coaching/clients/${id}/checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ send }),
      });
      const body = (await res.json().catch(() => ({}))) as { link?: string; sent?: boolean; week?: number; error?: string };
      if (res.status === 409 && body.error === "already_submitted") {
        toast.info(t("alreadySubmitted"));
        return;
      }
      if (!res.ok || !body.link) {
        toast.error(t("checkinFailed"));
        return;
      }
      if (send && body.sent) {
        toast.success(t("checkinSent", { week: body.week ?? 0 }));
      } else {
        await navigator.clipboard.writeText(body.link).catch(() => undefined);
        toast.success(send ? t("checkinNotSent") : tc("linkCopied"));
      }
      void load();
    } finally {
      setSending(false);
    }
  }

  async function setLifecycle(next: "paused" | "active" | "ended") {
    const at = new Date().toISOString();
    const patch =
      next === "paused"
        ? { status: "paused", paused_at: at }
        : next === "active"
          ? { status: "active", paused_at: null }
          : { status: "ended", ended_at: at };
    const { error } = await createDataClient().from("coaching_clients").update(patch).eq("id", id);
    if (error) {
      toast.error(t("updateFailed"));
      return;
    }
    toast.success(next === "paused" ? t("paused") : next === "active" ? t("resumed") : t("ended"));
    setConfirmEnd(false);
    void load();
  }

  if (row === undefined) {
    return (
      <div className="space-y-4" aria-busy>
        <div className="h-8 w-48 skeleton-shimmer rounded" />
        <div className="h-40 skeleton-shimmer rounded-xl border border-border" />
      </div>
    );
  }

  if (row === null) {
    return (
      <div className="space-y-4">
        <Link href="/clients" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2")}>
          <ArrowLeft className="size-4" />
          {t("back")}
        </Link>
        <p className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">{t("notFound")}</p>
      </div>
    );
  }

  const c = row.client;
  const ended = c.status === "ended";
  const startKg = num(c.start_weight_kg);
  const goalKg = num(c.goal_weight_kg);
  const done = subs.filter((s) => s.status !== "open").length;
  const kg = (n: number) => tc("kg", { value: n.toLocaleString(locale, { maximumFractionDigits: 1 }) });
  const packageLine = t("packageLine", {
    start: formatDay(c.start_date, locale),
    end: formatDay(c.end_date, locale),
    day: tw(String(c.checkin_weekday)),
    time: new Date(`2000-01-01T${c.checkin_time.slice(0, 5)}:00`).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }),
  });

  return (
    <div className="space-y-5">
      <Link href="/clients" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2")}>
        <ArrowLeft className="size-4" />
        {t("back")}
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/15 text-lg font-semibold text-primary">
            {(row.name.charAt(0) || "?").toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold text-foreground">{row.name}</h1>
              <StatusBadge status={row.status} />
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{reasonText(row, now)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {c.package_name} · {packageLine}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-md:flex-nowrap">
          {row.conversationId && (
            <Link href={`/inbox?c=${row.conversationId}`} className={cn(buttonVariants({ variant: "outline" }), "max-md:min-w-0 max-md:shrink")}>
              <MessageCircle className="size-4" />
              <span className="truncate">{tch("openChat")}</span>
            </Link>
          )}
          {canAct && !ended && (
            <DropdownMenu>
              <DropdownMenuTrigger className={cn(buttonVariants({ variant: "default" }), "max-md:min-w-0 max-md:flex-1 max-md:shrink")} disabled={sending}>
                <Send className="size-4" />
                <span className="truncate">{t("sendCheckin")}</span>
                <ChevronDown className="size-4 opacity-70" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onClick={() => void sendCheckin(true)}>
                  <Send className="size-4" />
                  {t("sendOnWhatsApp")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void sendCheckin(false)}>
                  <Link2 className="size-4" />
                  {t("copyCheckinLink")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canAct && !ended && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={t("more")} className={buttonVariants({ variant: "outline", size: "icon" })}>
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {c.status === "paused" ? (
                  <DropdownMenuItem onClick={() => void setLifecycle("active")}>
                    <Play className="size-4" />
                    {t("resume")}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => void setLifecycle("paused")}>
                    <Pause className="size-4" />
                    {t("pause")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem variant="destructive" onClick={() => setConfirmEnd(true)}>
                  <Square className="size-4" />
                  {t("end")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      <div role="tablist" aria-label={row.name} className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1 max-md:scrollbar-none">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors max-md:min-h-12 max-md:px-4 max-md:text-[15px]",
              tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${k}`)}
            {k === "checkins" && row.toReview && <span className="ml-1.5 inline-block size-2 rounded-full bg-amber-500 align-middle" aria-hidden />}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t("stats.weight")} value={row.latestWeightKg !== null ? kg(row.latestWeightKg) : "—"}>
              {row.weightChangeKg !== null && <span className="tabular-nums">{tc("kg", { value: signedKg(row.weightChangeKg, locale) })}</span>}
              {startKg !== null && goalKg !== null && (
                <span className="block">{t("stats.weightDetail", { start: kg(startKg), goal: kg(goalKg) })}</span>
              )}
            </Stat>
            <Stat label={t("stats.checkins")} value={t("stats.checkinsValue", { done, total: totalCheckins(c) })} />
            <Stat label={t("stats.meals")} value={String(row.mealsLast7Days)} />
            <Stat label={t("stats.next")} value={row.nextCheckin && !ended ? formatWhen(row.nextCheckin, locale, timeZone) : "—"} />
          </dl>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold text-foreground">{t("goal")}</h2>
              <p className={cn("mt-1 whitespace-pre-wrap text-sm", c.goal ? "text-foreground" : "text-muted-foreground")}>{c.goal || t("noGoal")}</p>
              <h2 className="mt-4 text-sm font-semibold text-foreground">{t("package")}</h2>
              <p className="mt-1 text-sm text-foreground">{c.package_name}</p>
              <p className="text-xs text-muted-foreground">{packageLine}</p>
            </section>
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-semibold text-foreground">{t("weightTrend")}</h2>
              {weights.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">{t("noWeights")}</p>
              ) : (
                <WeightBars weights={weights} goal={goalKg} format={kg} weekLabel={(w) => tch("week", { week: w })} />
              )}
            </section>
          </div>
        </div>
      )}

      {tab === "checkins" && (
        <div className="space-y-2">
          {reviewItems.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center">
              <ClipboardCheck className="size-7 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">
                {t("noCheckins", { date: row.nextCheckin ? formatWhen(row.nextCheckin, locale, timeZone) : formatDay(c.start_date, locale) })}
              </p>
            </div>
          )}
          {reviewItems.map((item, i) => {
            const expandable = item.state === "submitted" || item.state === "reviewed";
            const open = openSub === item.id;
            const previous = reviewItems.slice(i + 1).find((p) => p.state === "submitted" || p.state === "reviewed");
            return (
              <div key={item.id} className="rounded-xl border border-border bg-card">
                <button
                  type="button"
                  disabled={!expandable}
                  aria-expanded={expandable ? open : undefined}
                  onClick={() => setOpenSub(open ? null : item.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left disabled:cursor-default"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">{tch("week", { week: item.week })}</span>
                    <span className="block text-xs text-muted-foreground">
                      {item.submittedAt ? tch("submittedAt", { when: formatWhen(new Date(item.submittedAt), locale, timeZone) }) : tch("dueAt", { when: formatWhen(new Date(item.dueAt), locale, timeZone) })}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-medium",
                        item.state === "submitted" && "bg-amber-500/15 text-amber-700 night:text-amber-300",
                        item.state === "reviewed" && "bg-emerald-500/15 text-emerald-700 night:text-emerald-300",
                        item.state === "missed" && "bg-red-500/15 text-red-700 night:text-red-300",
                        item.state === "open" && "bg-muted text-muted-foreground",
                      )}
                    >
                      {tState(item.state)}
                    </span>
                    {expandable && <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />}
                  </span>
                </button>
                {open && (
                  <div className="border-t border-border p-4">
                    <CheckinReview
                      submission={item}
                      previous={previous?.answers ?? null}
                      canAct={canAct}
                      onReviewed={() => {
                        setOpenSub(null);
                        void load();
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === "food" && (
        <FoodDiary clientId={c.id} clientName={row.name} timeZone={timeZone} enabled={settings.foodDiaryEnabled} canAct={canAct} />
      )}

      {tab === "progress" && <ProgressPhotos clientName={row.name} weeks={progressWeeks} timeZone={timeZone} />}

      <Dialog open={confirmEnd} onOpenChange={setConfirmEnd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("endConfirmTitle", { name: row.name })}</DialogTitle>
            <DialogDescription>{t("endConfirmBody", { name: row.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmEnd(false)}>
              {tc("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void setLifecycle("ended")}>
              {t("end")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">{value}</dd>
      {children && <dd className="mt-0.5 text-xs text-muted-foreground">{children}</dd>}
    </div>
  );
}

function WeightBars({
  weights,
  goal,
  format,
  weekLabel,
}: {
  weights: { week: number; kg: number }[];
  goal: number | null;
  format: (n: number) => string;
  weekLabel: (w: number) => string;
}) {
  const values = weights.map((w) => w.kg).concat(goal !== null ? [goal] : []);
  const min = Math.min(...values) - 1;
  const max = Math.max(...values) + 1;
  const pct = (v: number) => ((v - min) / (max - min || 1)) * 100;
  return (
    <ul className="mt-3 space-y-1.5">
      {weights.slice(-10).map((w) => (
        <li key={w.week} className="grid grid-cols-[72px_1fr_72px] items-center gap-2 text-xs">
          <span className="text-muted-foreground">{weekLabel(w.week)}</span>
          <span className="relative h-2 rounded-full bg-muted">
            <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${Math.max(4, pct(w.kg))}%` }} />
          </span>
          <span className="text-right font-medium text-foreground tabular-nums">{format(w.kg)}</span>
        </li>
      ))}
    </ul>
  );
}
