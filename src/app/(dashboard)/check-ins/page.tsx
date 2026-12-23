"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, ClipboardCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useCoachingSettings } from "@/hooks/use-coaching-settings";
import { formatWhen } from "@/components/coaching/format";
import { checkinDisplayState } from "@/lib/coaching/schedule";
import type { CheckinAnswers, CheckinState } from "@/lib/coaching/types";
import { CheckinReview, type ReviewSubmission } from "@/components/coaching/checkin-review";
import { cn } from "@/lib/utils";

type Tab = "toReview" | "open" | "missed" | "reviewed";
const TABS: Tab[] = ["toReview", "open", "missed", "reviewed"];

interface SubRow {
  id: string;
  client_id: string;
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

const SUB_COLUMNS =
  "id, client_id, week_number, due_at, status, questions, answers, photos, client_note, submitted_at, reviewed_at, feedback";

export default function CheckinsPage() {
  return (
    <Suspense>
      <CheckinsQueue />
    </Suspense>
  );
}

function CheckinsQueue() {
  const t = useTranslations("Coaching.checkins");
  const tc = useTranslations("Coaching.common");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("open");
  const { accountId } = useAuth();
  const canAct = useCan("send-messages");
  const { settings, loaded } = useCoachingSettings();

  const [tab, setTab] = useState<Tab>("toReview");
  const [items, setItems] = useState<ReviewSubmission[] | null>(null);
  const [toReviewCount, setToReviewCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [previous, setPrevious] = useState<CheckinAnswers | null>(null);
  const [opened, setOpened] = useState<ReviewSubmission | null>(null);

  const load = useCallback(async () => {
    if (!accountId || !loaded) return;
    const db = createDataClient();
    const now = new Date();
    const missedBefore = new Date(now.getTime() - settings.missedAfterHours * 3_600_000).toISOString();
    const eightWeeks = new Date(now.getTime() - 56 * 86_400_000).toISOString();
    let q = db.from("checkin_submissions").select(SUB_COLUMNS).limit(100);
    if (tab === "toReview") q = q.eq("status", "submitted").order("submitted_at", { ascending: true });
    if (tab === "reviewed") q = q.eq("status", "reviewed").order("reviewed_at", { ascending: false });
    if (tab === "missed") q = q.eq("status", "open").lt("due_at", missedBefore).gte("due_at", eightWeeks).order("due_at", { ascending: false });
    if (tab === "open") q = q.eq("status", "open").gte("due_at", missedBefore).lte("due_at", now.toISOString()).order("due_at", { ascending: true });
    try {
      const [{ data, error }, countRes] = await Promise.all([
        q,
        db.from("checkin_submissions").select("id", { count: "exact", head: true }).eq("status", "submitted"),
      ]);
      if (error) throw error;
      const subs = (data ?? []) as SubRow[];
      const clientIds = [...new Set(subs.map((s) => s.client_id))];
      const { data: clientData } = clientIds.length
        ? await db.from("coaching_clients").select("id, contact_id, length_weeks, contact:contacts(name, phone)").in("id", clientIds)
        : { data: [] };
      const clients = new Map(
        ((clientData ?? []) as unknown as { id: string; contact_id: string; length_weeks: number; contact: { name: string | null; phone: string | null } | null }[]).map(
          (c) => [c.id, c],
        ),
      );
      const contactIds = [...new Set([...clients.values()].map((c) => c.contact_id))];
      const { data: convData } = contactIds.length
        ? await db.from("conversations").select("id, contact_id, last_message_at").in("contact_id", contactIds)
        : { data: [] };
      const convByContact = new Map<string, { id: string; last_message_at: string | null }>();
      for (const c of (convData ?? []) as { id: string; contact_id: string; last_message_at: string | null }[]) {
        const prev = convByContact.get(c.contact_id);
        if (!prev || (c.last_message_at ?? "") > (prev.last_message_at ?? "")) convByContact.set(c.contact_id, c);
      }
      setItems(
        subs.map((s) => {
          const client = clients.get(s.client_id);
          return {
            id: s.id,
            clientId: s.client_id,
            clientName: client?.contact?.name?.trim() || client?.contact?.phone || "",
            conversationId: client ? (convByContact.get(client.contact_id)?.id ?? null) : null,
            week: s.week_number,
            lengthWeeks: client?.length_weeks ?? 0,
            state: checkinDisplayState(s, now, settings.missedAfterHours),
            dueAt: s.due_at,
            submittedAt: s.submitted_at,
            reviewedAt: s.reviewed_at,
            questions: s.questions ?? [],
            answers: s.answers ?? {},
            photos: s.photos ?? [],
            clientNote: s.client_note,
            feedback: s.feedback,
          };
        }),
      );
      setToReviewCount(countRes.count ?? null);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [accountId, loaded, settings.missedAfterHours, tab]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
     
    void load();
  }, [load]);

  // Open the check-in named in the address, even if it isn't in this tab.
  useEffect(() => {
    if (!openId || !items) return;
    const hit = items.find((i) => i.id === openId);
    if (hit) {
       
      setOpened(hit);
      return;
    }
    void (async () => {
      const { data } = await createDataClient().from("checkin_submissions").select("status").eq("id", openId).maybeSingle();
      const status = (data as { status?: CheckinState } | null)?.status;
      if (status === "reviewed" && tab !== "reviewed") setTab("reviewed");
      else if (status === "submitted" && tab !== "toReview") setTab("toReview");
    })();
  }, [openId, items, tab]);

  useEffect(() => {
    if (!opened) return;
    let live = true;
    void (async () => {
      const { data } = await createDataClient()
        .from("checkin_submissions")
        .select("answers")
        .eq("client_id", opened.clientId)
        .lt("week_number", opened.week)
        .neq("status", "open")
        .order("week_number", { ascending: false })
        .limit(1);
      if (live) setPrevious(((data ?? [])[0] as { answers?: CheckinAnswers } | undefined)?.answers ?? null);
    })();
    return () => {
      live = false;
    };
  }, [opened]);

  const selectItem = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set("open", id);
      else next.delete("open");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      if (!id) setOpened(null);
    },
    [params, pathname, router],
  );

  const shownOpened = useMemo(() => (opened && items?.some((i) => i.id === opened.id) ? opened : null), [opened, items]);
  // Same clock as the client profile and food diary: the coach's coaching time zone, not the browser's.
  const when = (iso: string) => formatWhen(new Date(iso), locale, settings.timezone);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <div role="tablist" aria-label={t("title")} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 max-md:gap-2 max-md:scrollbar-none max-sm:-mx-4 max-sm:px-4">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => {
              setTab(k);
              setItems(null);
              selectItem(null);
            }}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors max-md:h-11 max-md:px-4 max-md:text-sm",
              tab === k ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t(`tabs.${k}`)}
            {k === "toReview" && toReviewCount !== null && toReviewCount > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-semibold text-white tabular-nums max-md:px-2 max-md:text-xs">{toReviewCount}</span>
            )}
          </button>
        ))}
      </div>

      {failed && !items && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-10 text-center">
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            {tc("tryAgain")}
          </Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <div className={cn("space-y-2", shownOpened && "hidden lg:block")}>
          {!items && !failed && [0, 1, 2].map((i) => <div key={i} className="h-16 skeleton-shimmer rounded-xl border border-border" aria-hidden />)}
          {items && items.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-6 py-10 text-center">
              <ClipboardCheck className="size-7 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">{tab === "toReview" ? t("emptyToReview") : t("emptyOther")}</p>
            </div>
          )}
          {items && items.length > 0 && (
            <ul className="space-y-2">
              {items.map((item) => {
                const active = shownOpened?.id === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={active || undefined}
                      onClick={() => {
                        setOpened(item);
                        selectItem(item.id);
                      }}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors max-md:min-h-16 max-md:py-3",
                        active ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/50",
                      )}
                    >
                      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                        {(item.clientName.charAt(0) || "?").toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">{item.clientName}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {t("week", { week: item.week })} ·{" "}
                          {item.submittedAt && tab !== "reviewed"
                            ? t("submittedAt", { when: when(item.submittedAt) })
                            : item.reviewedAt
                              ? t("reviewedAt", { when: when(item.reviewedAt) })
                              : t("dueAt", { when: when(item.dueAt) })}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className={cn("rounded-xl border border-border bg-card p-5", !shownOpened && "hidden lg:block")}>
          {shownOpened ? (
            <>
              <Button variant="ghost" size="sm" className="-ml-2 mb-3 lg:hidden" onClick={() => selectItem(null)}>
                <ArrowLeft className="size-4" />
                {t("back")}
              </Button>
              <CheckinReview
                submission={shownOpened}
                previous={previous}
                canAct={canAct}
                onReviewed={() => {
                  selectItem(null);
                  void load();
                }}
              />
            </>
          ) : (
            <p className="py-16 text-center text-sm text-muted-foreground">{t("select")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
