"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Clock, Columns3, Inbox, Plus, RefreshCw, ThumbsDown, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import {
  dealStatusFor,
  ENQUIRY_STAGE_KEYS,
  isEnquiryStageKey,
  type EnquiryStageKey,
  type LostReason,
} from "@/lib/coaching/enquiries";
import { EnquiryBoard } from "@/components/coaching/enquiry-board";
import { LostReasonDialog } from "@/components/coaching/lost-reason-dialog";
import { MakeClientSheet } from "@/components/coaching/make-client-sheet";
import { AddEnquiryDialog } from "@/components/coaching/add-enquiry-dialog";
import { EnquiryStagesSheet } from "@/components/coaching/enquiry-stages-sheet";
import { EnquiryDetailSheet } from "@/components/coaching/enquiry-detail-sheet";
import { DEFAULT_STAGE_NAMES, stageLabel } from "@/lib/coaching/enquiry-stages";
import { BoardsHeader } from "@/components/boards/board-tabs";
import { BoardSkeleton } from "@/components/boards/board-skeleton";
import { useStageReorder } from "@/components/boards/use-stage-reorder";
import { idsByPosition, withOrder } from "@/lib/pipelines/stage-order";
import { keepShownOrder, newStageOrderGuard, stageOrderUnchanged } from "@/lib/pipelines/stage-order-queue";
import { applyCardMove, type CardPlace } from "@/lib/pipelines/card-order";
import { endCardMove, mergeLoadedCards, newCardMoveGuard, startCardMove } from "@/lib/pipelines/card-move-guard";
import { saveCardMove } from "@/lib/pipelines/move-card";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";
import { LeadSourceFilterSelect, SourceFilterEmpty } from "@/components/lead-source/lead-source";
import { readWithLeadSource } from "@/lib/lead-source/compat";
import type { LeadSourceFilter } from "@/lib/lead-source/sources";

interface BoardData {
  /** null: no board yet and this role can't make one (a Viewer). */
  pipelineId: string | null;
  stages: BoardStage[];
  deals: BoardDeal[];
  conversations: BoardConversation[];
  clients: Map<string, string>;
}

/** How often the waiting times on the cards move on (screen only, no database call). */
const CLOCK_TICK_MS = 60_000;

// What a Viewer sees before anyone with edit rights has opened the board
// (which makes it): the default columns, empty. Matches the stages
// ensure_enquiries_pipeline creates (migration 073).
const DEFAULT_STAGE_COLORS: Record<EnquiryStageKey, string> = {
  new: "#3b82f6",
  replied: "#14b8a6",
  call_booked: "#f59e0b",
  payment_pending: "#f97316",
  won: "#22c55e",
  lost: "#64748b",
};
const EMPTY_BOARD_STAGES: BoardStage[] = ENQUIRY_STAGE_KEYS.map((key, position) => ({
  id: `default-${key}`,
  name: DEFAULT_STAGE_NAMES[key],
  color: DEFAULT_STAGE_COLORS[key],
  position,
  stage_key: key,
}));

interface OpportunityBoardViewProps {
  /** The board tabs, shown under the title row. */
  tabs: ReactNode;
  /** Called with the board's id once it is known (made on first use). */
  onBoardId?: (pipelineId: string) => void;
  /** Called after this screen adds, moves or closes a card, so tab counts refresh. */
  onCardsChanged?: () => void;
  /** Lead source filter (?source=); cards from other sources are hidden. */
  sourceFilter?: LeadSourceFilter;
  onSourceFilter?: (next: LeadSourceFilter) => void;
}

/**
 * The Opportunity board (the account's enquiries pipeline): what the
 * Enquiries screen showed before Boards. Loads its own data and refreshes
 * every minute while in use (useIdleRefresh) and when the tab comes back.
 */
export function OpportunityBoardView({
  tabs,
  onBoardId,
  onCardsChanged,
  sourceFilter = "all",
  onSourceFilter,
}: OpportunityBoardViewProps) {
  const t = useTranslations("Coaching.enquiries");
  const tc = useTranslations("Coaching.common");
  const tGate = useTranslations("GatedButton");
  const tBoards = useTranslations("Boards");
  const tStages = useTranslations("Coaching.enquiries.stages");
  const tSource = useTranslations("LeadSource");
  const { accountId } = useAuth();
  const canAct = useCan("send-messages");
  const canEditStages = useCan("edit-settings");

  const [data, setData] = useState<BoardData | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  // A card dropped on Lost or Won waits for the dialog; `place` is where it was dropped.
  const [lostCard, setLostCard] = useState<{ card: EnquiryCardData; stageId: string; place?: CardPlace } | null>(null);
  const [clientCard, setClientCard] = useState<{ card: EnquiryCardData; wonStageId: string | null; place?: CardPlace } | null>(null);
  const [adding, setAdding] = useState(false);
  // Taken when the sheet opens, so the board's refresh can't wipe unsaved edits.
  const [editingStages, setEditingStages] = useState<BoardStage[] | null>(null);
  const [openDealId, setOpenDealId] = useState<string | null>(null);
  const [openingStages, setOpeningStages] = useState(false);
  // A column move (or its save) during a refresh keeps the order on screen.
  const orderGuard = useRef(newStageOrderGuard());
  // A card move (or its save) during a refresh keeps the card where it was dropped.
  const moveGuard = useRef(newCardMoveGuard());
  const dataRef = useRef<BoardData | null>(null);
  useEffect(() => {
    dataRef.current = data;
  });

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createDataClient();
    const epochAtStart = orderGuard.current.epoch;
    const moveEpochAtStart = moveGuard.current.epoch;
    try {
      const { data: pipelineId, error } = await db.rpc("ensure_enquiries_pipeline", {
        p_account_id: accountId,
      });
      if (error) throw error;
      if (pipelineId === null || pipelineId === undefined) {
        // A Viewer on an account whose board isn't made yet: an empty board.
        setData({ pipelineId: null, stages: EMPTY_BOARD_STAGES, deals: [], conversations: [], clients: new Map() });
        setFailed(false);
        setNow(new Date());
        return;
      }
      if (typeof pipelineId !== "string") throw new Error("no board");
      const cutoff = new Date(Date.now() - CLOSED_SHOWN_DAYS * 86_400_000).toISOString();
      const [stagesRes, dealsRes] = await Promise.all([
        db
          .from("pipeline_stages")
          .select("id, name, color, position, stage_key")
          .eq("pipeline_id", pipelineId)
          .order("position"),
        // Before migration 080 the cards load without their source.
        readWithLeadSource((withSource) =>
          db
            .from("deals")
            .select(
              `id, stage_id, contact_id, title, position, status, lost_reason, created_at, updated_at, closed_at, ${withSource ? "lead_source, lead_source_detail, " : ""}contact:contacts(id, name, phone)`,
            )
            .eq("pipeline_id", pipelineId)
            .or(`status.eq.open,closed_at.gte.${cutoff}`)
            .order("created_at", { ascending: false })
            .limit(500),
        ),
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
      const loadedStages = (stagesRes.data ?? []) as BoardStage[];
      const keepOrder = !stageOrderUnchanged(orderGuard.current, epochAtStart);
      setData((cur) => ({
        pipelineId,
        stages: keepOrder && cur?.pipelineId === pipelineId ? keepShownOrder(cur.stages, loadedStages) : loadedStages,
        deals:
          cur?.pipelineId === pipelineId ? mergeLoadedCards(cur.deals, deals, moveGuard.current, moveEpochAtStart) : deals,
        conversations: (convRes.data ?? []) as BoardConversation[],
        clients: new Map(
          ((clientRes.data ?? []) as { id: string; contact_id: string }[]).map((c) => [c.contact_id, c.id]),
        ),
      }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setNow(new Date());
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);
  // Teammates' changes and new chats show within a minute while someone
  // uses the board, and at once when the tab comes back; nothing runs
  // while the tab is hidden or after five minutes with no input, so a
  // board left open doesn't keep the database awake (hooks/use-idle-refresh.ts).
  useIdleRefresh(true, load);
  // The cards' waiting times tick on the screen's own clock in between
  // (no database call).
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Tell the Boards screen which board this is, so a brand-new account's
  // board (made by the call above) gets its tab name.
  const boardId = data?.pipelineId;
  useEffect(() => {
    if (boardId) onBoardId?.(boardId);
  }, [boardId, onBoardId]);

  const monthStart = useMemo(() => new Date(now.getFullYear(), now.getMonth(), 1), [now]);
  const fullBoard = useMemo(
    () => (data ? buildEnquiryBoard(data, now, monthStart) : null),
    [data, now, monthStart],
  );
  // The lead source filter hides other cards; the summary chips still count the whole board.
  const board = useMemo(
    () =>
      fullBoard && sourceFilter !== "all"
        ? {
            ...fullBoard,
            columns: fullBoard.columns.map((c) => ({
              ...c,
              cards: c.cards.filter((card) => card.leadSource === sourceFilter),
            })),
          }
        : fullBoard,
    [fullBoard, sourceFilter],
  );
  const nameOf = useCallback(
    (stage: Pick<BoardStage, "stage_key" | "name">) => stageLabel(stage, (key) => tStages(key)),
    [tStages],
  );
  const keyOf = useCallback(
    (stageId: string) => {
      const key = data?.stages.find((s) => s.id === stageId)?.stage_key;
      return isEnquiryStageKey(key) ? key : null;
    },
    [data],
  );

  // The card shows in its new place at once; the save (move_deal) writes
  // only that card, and sets its status from the stage. If it fails the
  // card goes back, with a toast. `place`: the cards it was dropped
  // between; none (a menu move) puts it at the top of the stage.
  async function persistMove(card: EnquiryCardData, stageId: string, lostReason: LostReason | null, place?: CardPlace) {
    const before = dataRef.current?.deals.find((d) => d.id === card.dealId);
    if (!before) return;
    const sameStage = stageId === before.stage_id;
    const key = keyOf(stageId);
    const status = dealStatusFor(key);
    const patch = sameStage
      ? {}
      : {
          status,
          lost_reason: key === "lost" ? lostReason : null,
          closed_at: status === "open" ? null : new Date().toISOString(),
        };
    const move = {
      dealId: card.dealId,
      fromStageId: before.stage_id,
      toStageId: stageId,
      beforeId: place?.beforeId ?? null,
      afterId: place?.afterId ?? null,
    };
    // Where the screen puts it; if the database put it elsewhere (a
    // teammate moved cards there meanwhile, or cards the board doesn't
    // show sit there), the board reloads to show the team's order.
    const shownAt = applyCardMove(dataRef.current?.deals ?? [], move).find((d) => d.id === card.dealId)?.position;
    startCardMove(moveGuard.current, card.dealId);
    setData((cur) =>
      cur
        ? {
            ...cur,
            deals: applyCardMove(cur.deals, move).map((d) => (d.id === card.dealId ? { ...d, ...patch } : d)),
          }
        : cur,
    );
    const { card: saved, error } = await saveCardMove(
      createDataClient(),
      card.dealId,
      stageId,
      place ?? null,
      key === "lost" ? lostReason : null,
    );
    endCardMove(moveGuard.current, card.dealId);
    if (error) {
      setData((cur) => (cur ? { ...cur, deals: cur.deals.map((d) => (d.id === card.dealId ? before : d)) } : cur));
      toast.error(t("moveFailed"));
      void load();
      return;
    }
    if (saved) {
      setData((cur) =>
        cur
          ? {
              ...cur,
              deals: cur.deals.map((d) =>
                d.id === card.dealId
                  ? {
                      ...d,
                      stage_id: saved.stage_id,
                      position: saved.position,
                      status: saved.status,
                      lost_reason: saved.lost_reason,
                      closed_at: saved.closed_at,
                      updated_at: saved.updated_at,
                    }
                  : d,
              ),
            }
          : cur,
      );
      if (saved.position !== shownAt) void load();
    }
    // A move up or down inside a stage says nothing: the card is where it was dropped.
    if (sameStage) return;
    const stage = dataRef.current?.stages.find((s) => s.id === stageId);
    const stageName = stage ? nameOf(stage) : "";
    if (key === "lost") toast.success(t("lost.done", { name: card.name, stage: stageName }));
    else toast.success(t("moved", { name: card.name, stage: stageName }));
    onCardsChanged?.();
  }

  function onMove(card: EnquiryCardData, stageId: string, place?: CardPlace) {
    if (stageId === card.stageId) {
      // Up or down inside the stage (a drag); the menu never moves a card to its own stage.
      if (place) void persistMove(card, stageId, null, place);
      return;
    }
    const key = keyOf(stageId);
    if (key === "lost") {
      setLostCard({ card, stageId, place });
      return;
    }
    if (key === "won" && !card.clientId && card.contactId) {
      setClientCard({ card, wonStageId: stageId, place });
      return;
    }
    void persistMove(card, stageId, null, place);
  }

  // Owners and admins move the columns by dragging them; saved for everyone.
  const stagesRef = useRef<BoardStage[]>([]);
  useEffect(() => {
    stagesRef.current = data?.stages ?? [];
  });
  const { reorder: reorderStages, settled: stageMovesSettled } = useStageReorder({
    pipelineId: data?.pipelineId ?? null,
    currentIds: useCallback(() => idsByPosition(stagesRef.current), []),
    apply: useCallback((ids: string[]) => setData((cur) => (cur ? { ...cur, stages: withOrder(cur.stages, ids) } : cur)), []),
    reload: useCallback(() => void load(), [load]),
    nameOf: useCallback(
      (stageId: string) => {
        const stage = stagesRef.current.find((s) => s.id === stageId);
        return stage ? nameOf(stage) : "";
      },
      [nameOf],
    ),
    guard: orderGuard,
  });

  // The Edit stages sheet saves every stage's place, so it starts from
  // the order in the database (after any column move still saving),
  // never from an older copy that would undo a drag.
  async function openStagesSheet() {
    if (!data?.pipelineId || openingStages) return;
    const pipelineId = data.pipelineId;
    setOpeningStages(true);
    try {
      await stageMovesSettled();
      const { data: rows, error } = await createDataClient()
        .from("pipeline_stages")
        .select("id, name, color, position, stage_key")
        .eq("pipeline_id", pipelineId)
        .order("position");
      if (error || !rows) throw error ?? new Error("no stages");
      const fresh = rows as BoardStage[];
      orderGuard.current.epoch++;
      setData((cur) => (cur && cur.pipelineId === pipelineId ? { ...cur, stages: fresh } : cur));
      setEditingStages(fresh);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setOpeningStages(false);
    }
  }
  const columnMove = useMemo(
    () => ({ canMove: canEditStages && !!data?.pipelineId, onReorder: (ids: string[], movedId: string) => void reorderStages(ids, movedId) }),
    [canEditStages, data?.pipelineId, reorderStages],
  );

  const lostStageId = data?.stages.find((s) => s.stage_key === "lost")?.id ?? null;
  const newStageId = data?.stages.find((s) => s.stage_key === "new")?.id ?? null;
  const openContactIds = useMemo(
    () => new Set((data?.deals ?? []).filter((d) => d.status === "open" && d.contact_id).map((d) => d.contact_id as string)),
    [data],
  );
  const total = fullBoard?.columns.reduce((n, c) => n + c.cards.length, 0) ?? 0;
  const shown = board?.columns.reduce((n, c) => n + c.cards.length, 0) ?? 0;
  // Found on the whole board, not the filtered one: a card whose source
  // was just changed in its sheet keeps the sheet open (it leaves the
  // filtered board when the sheet closes).
  const openCard = useMemo(
    () => fullBoard?.columns.flatMap((c) => c.cards).find((c) => c.dealId === openDealId) ?? null,
    [fullBoard, openDealId],
  );
  // Remembered so the sheet's stage badge stays put while it slides shut.
  const [lastOpenStage, setLastOpenStage] = useState<BoardStage | undefined>(undefined);
  const currentStage = openCard ? data?.stages.find((s) => s.id === openCard.stageId) : undefined;
  if (currentStage && currentStage !== lastOpenStage) setLastOpenStage(currentStage);
  const openStage = currentStage ?? lastOpenStage;
  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of data?.deals ?? []) counts.set(d.stage_id, (counts.get(d.stage_id) ?? 0) + 1);
    return counts;
  }, [data]);

  return (
    <div className="space-y-5" data-testid="opportunity-board">
      <BoardsHeader
        actions={
          <>
            {canEditStages && (
              <Button
                variant="outline"
                disabled={!data?.pipelineId || openingStages}
                onClick={() => void openStagesSheet()}
                className="border-border text-muted-foreground hover:bg-muted"
                data-testid="opportunity-edit-stages"
              >
                <Columns3 className="size-4" />
                {t("editStages")}
              </Button>
            )}
            <GatedButton
              canAct={canAct}
              disabled={!data?.pipelineId}
              gateReason={tGate("reasons.createDeals")}
              onClick={() => setAdding(true)}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              data-testid="opportunity-add-enquiry"
            >
              <Plus className="size-4" />
              {tBoards("addCard")}
            </GatedButton>
          </>
        }
      />

      {tabs}

      {board && (
        <div className="flex flex-wrap items-center gap-2">
          <ul className="flex flex-wrap gap-2" aria-label={t("title")}>
            <SummaryChip icon={Clock} tone={board.summary.waiting > 0 ? "amber" : "muted"} label={t("waitingCount", { count: board.summary.waiting })} />
            <SummaryChip icon={Trophy} tone="green" label={t("wonThisMonth", { count: board.summary.wonThisMonth })} />
            <SummaryChip icon={ThumbsDown} tone="muted" label={t("lostThisMonth", { count: board.summary.lostThisMonth })} />
          </ul>
          {onSourceFilter && (
            <LeadSourceFilterSelect value={sourceFilter} onChange={onSourceFilter} className="sm:ml-auto" />
          )}
          {sourceFilter !== "all" && (
            // What the filtered board leaves out, so it agrees with the
            // Dashboard's "Leads by source" (which counts every lead of
            // the period, closed long ago or not).
            <p className="basis-full text-xs text-muted-foreground sm:text-right" data-testid="board-source-closed-note">
              {tSource("filter.closedNote", { days: CLOSED_SHOWN_DAYS })}
            </p>
          )}
        </div>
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

      {!board && !failed && (
        <>
          {/* The summary chips' shapes, so the board doesn't jump down when they arrive. */}
          <div className="flex flex-wrap gap-2" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-[26px] w-32 rounded-full skeleton-shimmer" />
            ))}
          </div>
          <BoardSkeleton />
        </>
      )}

      {board && total > 0 && shown === 0 && sourceFilter !== "all" && (
        <SourceFilterEmpty source={sourceFilter} onClear={() => onSourceFilter?.("all")} />
      )}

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
            onOpen: (card) => setOpenDealId(card.dealId),
            stageName: nameOf,
          }}
          columnMove={columnMove}
        />
      )}

      <EnquiryDetailSheet
        card={openCard}
        stageName={openStage ? nameOf(openStage) : ""}
        stageColor={openStage?.color ?? "transparent"}
        canAct={canAct}
        onOpenChange={(open) => !open && setOpenDealId(null)}
        onMakeClient={(card) => {
          setOpenDealId(null);
          setClientCard({ card, wonStageId: null });
        }}
        outsideFilter={openCard && sourceFilter !== "all" && openCard.leadSource !== sourceFilter ? sourceFilter : null}
        onLeadSourceSaved={(dealId, next) =>
          setData((cur) => (cur ? { ...cur, deals: cur.deals.map((d) => (d.id === dealId ? { ...d, ...next } : d)) } : cur))
        }
      />

      {data?.pipelineId && canEditStages && (
        <EnquiryStagesSheet
          open={!!editingStages}
          onOpenChange={(open) => !open && setEditingStages(null)}
          pipelineId={data.pipelineId}
          stages={editingStages ?? data.stages}
          counts={stageCounts}
          onSaved={() => {
            void load();
            onCardsChanged?.();
          }}
        />
      )}

      <LostReasonDialog
        name={lostCard?.card.name ?? null}
        onCancel={() => setLostCard(null)}
        onConfirm={async (reason) => {
          if (!lostCard) return;
          await persistMove(lostCard.card, lostCard.stageId, reason, lostCard.place);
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
                await persistMove(clientCard.card, clientCard.wonStageId as string, null, clientCard.place);
                setClientCard(null);
              }
            : undefined
        }
        onDone={async () => {
          const done = clientCard;
          setClientCard(null);
          // Dropped on Won, then made a client: making the client puts the
          // card at the top of Won; put it back where it was dropped.
          if (done?.wonStageId && done.place) {
            const { error } = await saveCardMove(createDataClient(), done.card.dealId, done.wonStageId, done.place);
            // The client is made and the card is in Won either way; only
            // its place in Won didn't save (the reload shows where it is).
            if (error) toast.error(t("moveFailed"));
          }
          void load();
          onCardsChanged?.();
        }}
      />

      {data?.pipelineId && newStageId && (
        <AddEnquiryDialog
          open={adding}
          onOpenChange={setAdding}
          pipelineId={data.pipelineId}
          newStageId={newStageId}
          openContactIds={openContactIds}
          onAdded={() => {
            void load();
            onCardsChanged?.();
          }}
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
