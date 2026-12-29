"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { isLeadSource } from "@/lib/lead-source/sources";
import {
  ArrowRight,
  CalendarDays,
  MessageCircle,
  Pencil,
  Plus,
  RotateCcw,
  StickyNote,
  Tag,
  Trash2,
  Trophy,
  UserCheck,
  UserRound,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { createDataClient } from "@/lib/data/client";
import { formatCurrency } from "@/lib/currency";
import { stageLabel } from "@/lib/coaching/enquiry-stages";
import { isLostReason } from "@/lib/coaching/enquiries";
import {
  CARD_ACTIVITY_FILTERS,
  CARD_ACTIVITY_PAGE,
  browserTimeZone,
  dayKey,
  describeRows,
  groupByDay,
  mergePages,
  nextCursor,
  type ActivityLine,
  type ActorView,
  type CardActivityFilter,
  type CardActivityRow,
  type DescribeContext,
  type LineIcon,
} from "@/lib/audit/card-activity";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ICONS: Record<LineIcon, { icon: LucideIcon; className: string }> = {
  created: { icon: Plus, className: "bg-sky-500/15 text-sky-700 night:text-sky-300" },
  move: { icon: ArrowRight, className: "bg-cyan-500/15 text-cyan-700 night:text-cyan-300" },
  won: { icon: Trophy, className: "bg-emerald-500/15 text-emerald-700 night:text-emerald-300" },
  lost: { icon: XCircle, className: "bg-red-500/15 text-red-700 night:text-red-300" },
  reopen: { icon: RotateCcw, className: "bg-cyan-500/15 text-cyan-700 night:text-cyan-300" },
  edit: { icon: Pencil, className: "bg-muted text-muted-foreground" },
  user: { icon: UserRound, className: "bg-violet-500/15 text-violet-700 night:text-violet-300" },
  note: { icon: StickyNote, className: "bg-muted text-muted-foreground" },
  tag: { icon: Tag, className: "bg-violet-500/15 text-violet-700 night:text-violet-300" },
  client: { icon: UserCheck, className: "bg-emerald-500/15 text-emerald-700 night:text-emerald-300" },
  message: { icon: MessageCircle, className: "bg-green-500/15 text-green-700 night:text-green-300" },
  call: { icon: CalendarDays, className: "bg-amber-500/15 text-amber-700 night:text-amber-300" },
  deleted: { icon: Trash2, className: "bg-red-500/15 text-red-700 night:text-red-300" },
};

interface CardActivityProps {
  dealId: string;
  /** The currency the card shows its value in (dealCurrency). */
  currency: string;
}

type Loaded = {
  key: string;
  rows: CardActivityRow[];
  more: { at: string; key: string } | null;
  failed: boolean;
};

/**
 * A card's Activity tab: everything that happened to it, newest first,
 * grouped by day, with a filter on top (migration 078, card_activity).
 * Loads when the tab opens and when the filter changes; "Show older"
 * fetches the next page. No refresh loop: reopening the card reloads it.
 */
export function CardActivity({ dealId, currency }: CardActivityProps) {
  const t = useTranslations("Boards.activity");
  const tStages = useTranslations("Coaching.enquiries.stages");
  const tSource = useTranslations("LeadSource.sources");
  const tLost = useTranslations("Coaching.enquiries.lost.reasons");
  const format = useFormatter();
  const tz = useMemo(() => browserTimeZone(), []);
  const [filter, setFilter] = useState<CardActivityFilter>("all");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const viewKey = `${dealId}:${filter}:${attempt}`;
  const current = loaded && loaded.key === viewKey ? loaded : null;
  const seq = useRef(0);

  const fetchPage = useCallback(
    async (before: { at: string; key: string } | null) => {
      const { data, error } = await createDataClient().rpc("card_activity", {
        p_deal_id: dealId,
        p_filter: filter,
        p_before_at: before?.at ?? null,
        p_before_key: before?.key ?? null,
        p_limit: CARD_ACTIVITY_PAGE,
        p_tz: tz,
      });
      if (error) return null;
      return (Array.isArray(data) ? data : []) as CardActivityRow[];
    },
    [dealId, filter, tz],
  );

  useEffect(() => {
    const mine = ++seq.current;
    (async () => {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setLoaded({ key: viewKey, rows: page ?? [], more: page ? nextCursor(page) : null, failed: !page });
    })();
  }, [fetchPage, viewKey]);

  async function loadMore() {
    if (!current?.more || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    const page = await fetchPage(current.more);
    setLoadingMore(false);
    if (mine !== seq.current) return;
    setLoaded((prev) =>
      prev && prev.key === viewKey
        ? page
          ? { ...prev, rows: mergePages(prev.rows, page), more: nextCursor(page) }
          : { ...prev, more: null }
        : prev,
    );
  }

  const ctx = useMemo<DescribeContext>(
    () => ({
      stageName: (s) => (s ? stageLabel({ stage_key: s.key, name: s.name }, (key) => tStages(key)) : t("removedStage")),
      money: (value, cur) => formatCurrency(value, cur),
      currency,
      lostReason: (r) => (isLostReason(r) ? tLost(r) : r),
      date: (d) => format.dateTime(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
      time: (iso) => format.dateTime(new Date(iso), { hour: "numeric", minute: "2-digit", timeZone: tz }),
      clientStatus: (s) => (s === "active" || s === "paused" || s === "ended" ? t(`clientStatus.${s}`) : s),
      formerMember: t("formerMember"),
      otherContact: t("otherContact"),
      sourceName: (s) => (isLeadSource(s) ? tSource(s) : s),
    }),
    [currency, format, t, tLost, tStages, tSource, tz],
  );

  const { ref: chipRowRef, update: updateChipFade, fade: chipFade, style: chipFadeStyle } = useChipRowFade();

  const days = useMemo(() => (current ? groupByDay(describeRows(current.rows, ctx, filter), tz) : []), [current, ctx, filter, tz]);

  const dayLabel = useCallback(
    (day: string) => {
      const date = format.dateTime(new Date(`${day}T12:00:00Z`), {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(day.slice(0, 4) !== dayKey(new Date().toISOString(), tz).slice(0, 4) ? { year: "numeric" as const } : {}),
        timeZone: "UTC",
      });
      const today = dayKey(new Date().toISOString(), tz);
      const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString(), tz);
      if (day === today) return t("today", { date });
      if (day === yesterday) return t("yesterday", { date });
      return date;
    },
    [format, t, tz],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="card-activity">
      {/* Laptops: the chips wrap, so all six show in the card's panel.
          Phones: one row that scrolls sideways (44px chips), its edges
          fading where more chips are off to that side (a mask, so it
          works on any background and never covers a chip's tap). */}
      <div
        ref={chipRowRef}
        onScroll={updateChipFade}
        style={chipFadeStyle}
        data-fade-start={chipFade.start || undefined}
        data-fade-end={chipFade.end || undefined}
        className="flex gap-2 px-4 pb-2 pt-3 md:flex-wrap max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[-webkit-mask-image:var(--chip-fade)] max-md:[mask-image:var(--chip-fade)]"
        role="group"
        aria-label={t("filtersLabel")}
      >
        {CARD_ACTIVITY_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            data-testid={`card-activity-filter-${f}`}
            onClick={() => setFilter(f)}
            className={cn(
              "shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-4 max-md:text-sm",
              filter === f
                ? "border-primary/40 bg-primary/15 font-semibold text-foreground"
                : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t(`filters.${f}`)}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {!current ? (
          <ActivitySkeleton />
        ) : current.failed ? (
          <div className="space-y-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            <p>{t("loadFailed")}</p>
            <Button variant="outline" size="sm" className="cursor-pointer max-md:min-h-11" onClick={() => setAttempt((a) => a + 1)}>
              {t("retry")}
            </Button>
          </div>
        ) : days.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground" data-testid="card-activity-empty">
            {filter === "all" ? t("empty") : t("emptyFilter")}
          </p>
        ) : (
          <div className="space-y-4 pt-2">
            {days.map((d) => (
              <section key={d.day} aria-label={dayLabel(d.day)} data-testid="card-activity-day">
                <h3 className="pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{dayLabel(d.day)}</h3>
                <ol className="space-y-0">
                  {d.lines.map((line, i) => (
                    <Line key={line.id} line={line} last={i === d.lines.length - 1} ctx={{ time: ctx.time }} />
                  ))}
                </ol>
              </section>
            ))}
            {current.more && (
              <Button
                variant="outline"
                size="sm"
                className="w-full cursor-pointer max-md:min-h-11"
                disabled={loadingMore}
                onClick={() => void loadMore()}
                data-testid="card-activity-older"
              >
                {t("older")}
              </Button>
            )}
            {loadingMore && <ActivitySkeleton rows={2} />}
          </div>
        )}
        <p className="pt-4 text-xs text-muted-foreground">{t("footer")}</p>
      </div>
    </div>
  );
}

/** How far each edge of the phone chip row fades. */
const CHIP_FADE = "32px";

/**
 * Which edges of a sideways-scrolling row have more off to that side,
 * as a mask (--chip-fade) the row applies on phones. Updates on scroll
 * and when the row or a chip changes size (a language switch); no timer.
 */
function useChipRowFade() {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ start: false, end: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = Math.abs(el.scrollLeft);
    const start = left > 1;
    const end = el.scrollWidth - el.clientWidth - left > 1;
    setFade((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [update]);

  const style = useMemo(
    () =>
      ({
        "--chip-fade": `linear-gradient(to right, transparent 0, #000 ${fade.start ? CHIP_FADE : "0px"}, #000 calc(100% - ${
          fade.end ? CHIP_FADE : "0px"
        }), transparent 100%)`,
      }) as CSSProperties,
    [fade],
  );

  return { ref, update, fade, style };
}

function Actor({ actor }: { actor: ActorView }) {
  const t = useTranslations("Boards.activity");
  if (actor.type === "person") {
    return (
      <>
        <strong className="font-semibold">{actor.name || t("formerMember")}</strong>{" "}
        {actor.role && (actor.role === "owner" || actor.role === "admin" || actor.role === "agent" || actor.role === "viewer") && (
          <span className="ml-1 rounded bg-muted px-1.5 py-0.5 align-middle text-[11px] font-medium text-muted-foreground">
            {t(`roles.${actor.role}`)}
          </span>
        )}
      </>
    );
  }
  const label =
    actor.type === "automation"
      ? t("automation", { name: actor.name })
      : actor.type === "ai"
        ? t("ai")
        : actor.type === "website_form"
          ? t("websiteForm")
        : actor.type === "google_sheet"
          ? t("googleSheet")
        : actor.type === "chat"
          ? t("whatsapp")
          : t("system");
  return <strong className="font-semibold">{label}</strong>;
}

function Line({ line, last, ctx }: { line: ActivityLine; last: boolean; ctx: { time: (iso: string) => string } }) {
  const t = useTranslations("Boards.activity");
  const { icon: Icon, className } = ICONS[line.icon];
  return (
    <li className="flex gap-3" data-testid="card-activity-line" data-kind={line.kind} data-message={line.message}>
      <div className="flex w-7 flex-col items-center">
        <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", className)} aria-hidden>
          <Icon className="size-3.5" />
        </span>
        {!last && <span className="min-h-3 w-px flex-1 bg-border" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 space-y-1 pb-4">
        <p className="text-sm leading-snug text-foreground">
          <Actor actor={line.actor} /> {t(`lines.${line.message}`, line.values)}
        </p>
        {line.detail && (
          <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-[13px] text-muted-foreground">
            {line.detail}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <time dateTime={line.at} className="text-xs text-muted-foreground">
            {ctx.time(line.at)}
          </time>
          {line.chatId && (
            <Link
              href={`/inbox?c=${line.chatId}`}
              className="cursor-pointer text-xs font-medium text-primary hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
              data-testid="card-activity-open-chat"
            >
              {t("openChat")}
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}

function ActivitySkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-4 pt-2" aria-hidden data-testid="card-activity-skeleton">
      <Skeleton className="h-3 w-28" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className={cn("h-4", i % 2 ? "w-3/5" : "w-4/5")} />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}
