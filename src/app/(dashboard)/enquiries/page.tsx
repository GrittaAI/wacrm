"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Clock, Inbox, LayoutGrid, Plus, RefreshCw, ThumbsDown, Trophy } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GatedButton } from "@/components/ui/gated-button";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import {
  buildEnquiryBoard,
  CLOSED_SHOWN_DAYS,
  type BoardConversation,
  type BoardDeal,
  type BoardStage,
  type EnquiryCardData,
} from "@/lib/coaching/enquiry-board";
import { dealStatusFor, isEnquiryStageKey, type LostReason } from "@/lib/coaching/enquiries";
import { EnquiryBoard } from "@/components/coaching/enquiry-board";
import { LostReasonDialog } from "@/components/coaching/lost-reason-dialog";
import { MakeClientSheet } from "@/components/coaching/make-client-sheet";
import { AddEnquiryDialog } from "@/components/coaching/add-enquiry-dialog";

interface BoardData {
  pipelineId: string;
  stages: BoardStage[];
  deals: BoardDeal[];
  conversations: BoardConversation[];
  clients: Map<string, string>;
}

const REFRESH_MS = 60_000;

export default function EnquiriesPage() {
  const t = useTranslations("Coaching.enquiries");
  const tc = useTranslations("Coaching.common");
  const tGate = useTranslations("GatedButton");
  const { accountId } = useAuth();
  const canAct = useCan("send-messages");

  const [data, setData] = useState<BoardData | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [lostCard, setLostCard] = useState<{ card: EnquiryCardData; stageId: string } | null>(null);
  const [clientCard, setClientCard] = useState<{ card: EnquiryCardData; wonStageId: string | null } | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createDataClient();
    try {
      const { data: pipelineId, error } = await db.rpc("ensure_enquiries_pipeline", {
        p_account_id: accountId,
      });
      if (error || typeof pipelineId !== "string") throw error ?? new Error("no board");
      const cutoff = new Date(Date.now() - CLOSED_SHOWN_DAYS * 86_400_000).toISOString();
      const [stagesRes, dealsRes] = await Promise.all([
        db
          .from("pipeline_stages")
          .select("id, name, color, position, stage_key")
          .eq("pipeline_id", pipelineId)
          .order("position"),
        db
          .from("deals")
          .select("id, stage_id, contact_id, title, status, lost_reason, created_at, updated_at, closed_at, contact:contacts(id, name, phone)")
          .eq("pipeline_id", pipelineId)
          .or(`status.eq.open,closed_at.gte.${cutoff}`)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);
      if (stagesRes.error || dealsRes.error) throw stagesRes.error ?? dealsRes.error;
      const deals = (dealsRes.data ?? []) as unknown as BoardDeal[];
      const contactIds = [...new Set(deals.map((d) => d.contact_id).filter((id): id is string => !!id))];
      const [convRes, clientRes] = contactIds.length
        ? await Promise.all([
            db
              .from("conversations")
              .select("id, contact_id, last_message_text, last_message_at, last_inbound_at, last_reply_at")
              .in("contact_id", contactIds),
            db.from("coaching_clients").select("id, contact_id").in("contact_id", contactIds),
          ])
        : [{ data: [] }, { data: [] }];
      setData({
        pipelineId,
        stages: (stagesRes.data ?? []) as BoardStage[],
        deals,
        conversations: (convRes.data ?? []) as BoardConversation[],
        clients: new Map(
          ((clientRes.data ?? []) as { id: string; contact_id: string }[]).map((c) => [c.contact_id, c.id]),
        ),
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setNow(new Date());
  }, [accountId]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const monthStart = useMemo(() => new Date(now.getFullYear(), now.getMonth(), 1), [now]);
  const board = useMemo(
    () => (data ? buildEnquiryBoard(data, now, monthStart) : null),
    [data, now, monthStart],
  );
  const keyOf = useCallback(
    (stageId: string) => {
      const key = data?.stages.find((s) => s.id === stageId)?.stage_key;
      return isEnquiryStageKey(key) ? key : null;
    },
    [data],
  );

  async function persistMove(card: EnquiryCardData, stageId: string, lostReason: LostReason | null) {
    if (!data) return;
    const key = keyOf(stageId);
    const patch = { stage_id: stageId, status: dealStatusFor(key), lost_reason: key === "lost" ? lostReason : null };
    const before = data.deals;
    const closedAt = patch.status === "open" ? null : new Date().toISOString();
    setData({
      ...data,
      deals: data.deals.map((d) => (d.id === card.dealId ? { ...d, ...patch, closed_at: closedAt } : d)),
    });
    const { error } = await createDataClient().from("deals").update(patch).eq("id", card.dealId);
    if (error) {
      setData((cur) => (cur ? { ...cur, deals: before } : cur));
      toast.error(t("moveFailed"));
      return;
    }
    if (key === "lost") toast.success(t("lost.done", { name: card.name }));
    else toast.success(t("moved", { name: card.name, stage: key ? t(`stages.${key}`) : "" }));
  }

  function onMove(card: EnquiryCardData, stageId: string) {
    const key = keyOf(stageId);
    if (key === "lost") {
      setLostCard({ card, stageId });
      return;
    }
    if (key === "won" && !card.clientId && card.contactId) {
      setClientCard({ card, wonStageId: stageId });
      return;
    }
    void persistMove(card, stageId, null);
  }

  const lostStageId = data?.stages.find((s) => s.stage_key === "lost")?.id ?? null;
  const newStageId = data?.stages.find((s) => s.stage_key === "new")?.id ?? null;
  const openContactIds = useMemo(
    () => new Set((data?.deals ?? []).filter((d) => d.status === "open" && d.contact_id).map((d) => d.contact_id as string)),
    [data],
  );
  const total = board?.columns.reduce((n, c) => n + c.cards.length, 0) ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/pipelines"
            className={cn(buttonVariants({ variant: "outline" }), "border-border text-muted-foreground hover:bg-muted")}
          >
            <LayoutGrid className="size-4" />
            {t("otherBoards")}
          </Link>
          <GatedButton
            canAct={canAct && !!data}
            gateReason={tGate("reasons.createDeals")}
            onClick={() => setAdding(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-4" />
            {t("add")}
          </GatedButton>
        </div>
      </div>

      {board && (
        <ul className="flex flex-wrap gap-2" aria-label={t("title")}>
          <SummaryChip icon={Clock} tone={board.summary.waiting > 0 ? "amber" : "muted"} label={t("waitingCount", { count: board.summary.waiting })} />
          <SummaryChip icon={Trophy} tone="green" label={t("wonThisMonth", { count: board.summary.wonThisMonth })} />
          <SummaryChip icon={ThumbsDown} tone="muted" label={t("lostThisMonth", { count: board.summary.lostThisMonth })} />
        </ul>
      )}

      {failed && !board && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-10 text-center">
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            {tc("tryAgain")}
          </Button>
        </div>
      )}

      {!board && !failed && <BoardSkeleton />}

      {board && total === 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-card/50 p-4">
          <Inbox className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="text-sm font-medium text-foreground">{t("emptyTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
          </div>
        </div>
      )}

      {board && (
        <EnquiryBoard
          actions={{
            canAct,
            now,
            columns: board.columns,
            onMove,
            onMakeClient: (card) => setClientCard({ card, wonStageId: null }),
            onMarkLost: (card) => lostStageId && setLostCard({ card, stageId: lostStageId }),
          }}
        />
      )}

      <LostReasonDialog
        name={lostCard?.card.name ?? null}
        onCancel={() => setLostCard(null)}
        onConfirm={async (reason) => {
          if (!lostCard) return;
          await persistMove(lostCard.card, lostCard.stageId, reason);
          setLostCard(null);
        }}
      />

      <MakeClientSheet
        contact={
          clientCard?.card.contactId
            ? { id: clientCard.card.contactId, name: clientCard.card.name, phone: clientCard.card.phone }
            : null
        }
        dealId={clientCard?.card.dealId ?? null}
        onOpenChange={(open) => !open && setClientCard(null)}
        onMarkWonOnly={
          clientCard?.wonStageId
            ? async () => {
                await persistMove(clientCard.card, clientCard.wonStageId as string, null);
                setClientCard(null);
              }
            : undefined
        }
        onDone={() => {
          setClientCard(null);
          void load();
        }}
      />

      {data && newStageId && (
        <AddEnquiryDialog
          open={adding}
          onOpenChange={setAdding}
          pipelineId={data.pipelineId}
          newStageId={newStageId}
          openContactIds={openContactIds}
          onAdded={() => void load()}
        />
      )}
    </div>
  );
}

const CHIP_TONE = {
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-700 night:text-amber-300",
  green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 night:text-emerald-300",
  muted: "border-border bg-muted/50 text-muted-foreground",
} as const;

function SummaryChip({
  icon: Icon,
  label,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone: keyof typeof CHIP_TONE;
}) {
  return (
    <li className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${CHIP_TONE[tone]}`}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </li>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden" aria-hidden>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-72 min-w-[240px] flex-1 animate-pulse rounded-xl border border-border bg-muted/30" />
      ))}
    </div>
  );
}
