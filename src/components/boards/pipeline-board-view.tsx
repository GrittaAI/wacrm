"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Plus, Settings } from "lucide-react";
import { createDataClient } from "@/lib/data/client";
import type { Pipeline, PipelineStage, Deal } from "@/types";
import { PipelineBoard } from "@/components/pipelines/pipeline-board";
import { PipelineSettings } from "@/components/pipelines/pipeline-settings";
import { DealForm } from "@/components/pipelines/deal-form";
import { PipelineAnalytics } from "@/components/pipelines/pipeline-analytics";
import { GatedButton } from "@/components/ui/gated-button";
import { useCan } from "@/hooks/use-can";
import { BoardsHeader } from "@/components/boards/board-tabs";
import { BoardSkeleton } from "@/components/boards/board-skeleton";
import { useStageReorder } from "@/components/boards/use-stage-reorder";
import { idsByPosition, withOrder } from "@/lib/pipelines/stage-order";
import { keepShownOrder, newStageOrderGuard, stageOrderUnchanged } from "@/lib/pipelines/stage-order-queue";
import { applyCardMove, type CardMove } from "@/lib/pipelines/card-order";
import { endCardMove, mergeLoadedCards, newCardMoveGuard, startCardMove } from "@/lib/pipelines/card-move-guard";
import { saveCardMove } from "@/lib/pipelines/move-card";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";
import { LeadSourceFilterSelect, SourceFilterEmpty } from "@/components/lead-source/lead-source";
import { matchesSource, type LeadSourceFilter } from "@/lib/lead-source/sources";

interface PipelineBoardViewProps {
  pipeline: Pipeline;
  /** The board tabs, shown under the title row. */
  tabs: ReactNode;
  /** The board was renamed or deleted: reload the tabs. */
  onBoardsChanged: () => void;
  /** The board was deleted: leave it (before the tabs reload). */
  onBoardDeleted: (pipelineId: string) => void;
  /** A deal was added, moved, edited or deleted, so tab counts refresh. */
  onCardsChanged?: () => void;
  /** Lead source filter (?source=); cards from other sources are hidden. */
  sourceFilter?: LeadSourceFilter;
  onSourceFilter?: (next: LeadSourceFilter) => void;
}

/**
 * Any board other than Opportunity: what the Pipelines screen showed for
 * the selected pipeline (numbers, the drag board, its settings and the
 * deal form). Picking a board and adding one now live in the tabs.
 */
export function PipelineBoardView({
  pipeline,
  tabs,
  onBoardsChanged,
  onBoardDeleted,
  onCardsChanged,
  sourceFilter = "all",
  onSourceFilter,
}: PipelineBoardViewProps) {
  const tBoards = useTranslations("Boards");
  const tGate = useTranslations("GatedButton");
  // "Could not load this board", the same toast the Opportunity board shows.
  const tEnquiries = useTranslations("Coaching.enquiries");
  // Board settings (rename, stages, delete) are admin-class writes;
  // deals are operational and need agent+.
  const canEditSettings = useCan("edit-settings");
  const canCreateDeals = useCan("send-messages");

  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openingSettings, setOpeningSettings] = useState(false);
  // A column move (or its save) during a refresh keeps the order on screen.
  const orderGuard = useRef(newStageOrderGuard());
  // A card move (or its save) during a reload keeps the card where it was dropped.
  const moveGuard = useRef(newCardMoveGuard());
  const dealsRef = useRef<Deal[]>([]);
  useEffect(() => {
    dealsRef.current = deals;
  });

  // Deal form state lives here so both the top-bar "Add deal" and the
  // per-column "+" open the same sheet.
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [defaultStageId, setDefaultStageId] = useState<string>("");

  const pipelineId = pipeline.id;

  const loadStages = useCallback(async () => {
    const { data } = await createDataClient()
      .from("pipeline_stages")
      .select("*")
      .eq("pipeline_id", pipelineId)
      .order("position");
    return (data ?? []) as PipelineStage[];
  }, [pipelineId]);

  const loadDeals = useCallback(async () => {
    const { data } = await createDataClient()
      .from("deals")
      .select("*, contact:contacts(*), assignee:profiles!deals_assigned_to_fkey(*)")
      .eq("pipeline_id", pipelineId)
      .order("created_at", { ascending: false });
    return (data ?? []) as Deal[];
  }, [pipelineId]);

  // The view is keyed by board, so this runs once per board opened; the
  // state updates happen after the awaits, not in the effect body.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, d] = await Promise.all([loadStages(), loadDeals()]);
      if (cancelled) return;
      setStages(s);
      setDeals(d);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStages, loadDeals]);

  const refreshStages = useCallback(async () => {
    const epochAtStart = orderGuard.current.epoch;
    const loadedStages = await loadStages();
    const keepOrder = !stageOrderUnchanged(orderGuard.current, epochAtStart);
    setStages((cur) => (keepOrder ? keepShownOrder(cur, loadedStages) : loadedStages));
  }, [loadStages]);

  // Picks up the cards as saved, keeping any move still on its way.
  const reloadDeals = useCallback(async () => {
    const epochAtStart = moveGuard.current.epoch;
    const loadedDeals = await loadDeals();
    setDeals((cur) => mergeLoadedCards(cur, loadedDeals, moveGuard.current, epochAtStart));
  }, [loadDeals]);

  const refreshDeals = useCallback(async () => {
    await reloadDeals();
    onCardsChanged?.();
  }, [reloadDeals, onCardsChanged]);

  // Teammates' moves and new cards show within a minute while someone
  // uses the board, and at once when the tab comes back. Nothing runs
  // while the tab is hidden or after five minutes with no input, so a
  // board left open doesn't keep the database awake (hooks/use-idle-refresh.ts).
  useIdleRefresh(loaded, reloadDeals);

  // A dropped card shows in its new place at once; the save writes only
  // that card (move_deal). If it fails the card goes back, with a toast.
  const handleDealMoved = useCallback(
    async (move: CardMove) => {
      const before = dealsRef.current.find((d) => d.id === move.dealId);
      if (!before) return;
      // Where the screen puts it; the database works it out the same way
      // unless a teammate moved cards there meanwhile (or the stage had to
      // be renumbered), and then the board reloads to show the team's order.
      const shownAt = applyCardMove(dealsRef.current, move).find((d) => d.id === move.dealId)?.position;
      startCardMove(moveGuard.current, move.dealId);
      setDeals((prev) => applyCardMove(prev, move));
      const { card, error } = await saveCardMove(createDataClient(), move.dealId, move.toStageId, move);
      endCardMove(moveGuard.current, move.dealId);
      if (error) {
        setDeals((prev) =>
          prev.map((d) => (d.id === move.dealId ? { ...d, stage_id: before.stage_id, position: before.position } : d)),
        );
        toast.error(tBoards("cardMove.failed", { card: before.title }));
        void reloadDeals();
        return;
      }
      if (card) {
        setDeals((prev) =>
          prev.map((d) =>
            d.id === move.dealId
              ? { ...d, stage_id: card.stage_id, position: card.position, updated_at: card.updated_at ?? d.updated_at }
              : d,
          ),
        );
        if (card.position !== shownAt) void reloadDeals();
      }
      if (move.fromStageId !== move.toStageId) onCardsChanged?.();
    },
    [onCardsChanged, reloadDeals, tBoards],
  );

  // Owners and admins move the columns by dragging them; saved for everyone.
  const stagesRef = useRef<PipelineStage[]>([]);
  useEffect(() => {
    stagesRef.current = stages;
  });
  const { reorder: reorderStages, settled: stageMovesSettled } = useStageReorder({
    pipelineId,
    currentIds: useCallback(() => idsByPosition(stagesRef.current), []),
    apply: useCallback((ids: string[]) => setStages((cur) => withOrder(cur, ids)), []),
    reload: useCallback(() => void refreshStages(), [refreshStages]),
    nameOf: useCallback((stageId: string) => stagesRef.current.find((s) => s.id === stageId)?.name ?? "", []),
    guard: orderGuard,
  });

  // Edit board saves every stage's place, so it opens on the order in
  // the database (after any column move still saving), never on an
  // older copy that would undo a drag.
  const openSettings = useCallback(async () => {
    if (openingSettings) return;
    setOpeningSettings(true);
    try {
      // Gives up waiting after a while (settled's timeout) and loads anyway.
      await stageMovesSettled();
      const fresh = await loadStages();
      orderGuard.current.epoch++;
      if (fresh.length) setStages(fresh);
      setSettingsOpen(true);
    } catch {
      toast.error(tEnquiries("loadFailed"));
    } finally {
      setOpeningSettings(false);
    }
  }, [loadStages, openingSettings, stageMovesSettled, tEnquiries]);
  const columnMove = useMemo(
    () => ({ canMove: canEditSettings, onReorder: (ids: string[], movedId: string) => void reorderStages(ids, movedId) }),
    [canEditSettings, reorderStages],
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      setEditingDeal(null);
      setDefaultStageId(stageId ?? stages[0]?.id ?? "");
      setDealFormOpen(true);
    },
    [stages],
  );

  const handleEditDeal = useCallback((deal: Deal) => {
    setEditingDeal(deal);
    setDefaultStageId(deal.stage_id);
    setDealFormOpen(true);
  }, []);

  // The lead source filter: the numbers and the board show only matching cards.
  const shownDeals = useMemo(
    () => (sourceFilter === "all" ? deals : deals.filter((d) => matchesSource(d, sourceFilter))),
    [deals, sourceFilter],
  );

  return (
    <div className="space-y-5" data-testid="pipeline-board" data-board-id={pipelineId}>
      <BoardsHeader
        actions={
          <>
            <GatedButton
              variant="outline"
              canAct={canEditSettings}
              gateReason={tGate("reasons.createPipelines")}
              disabled={!loaded || openingSettings}
              onClick={() => void openSettings()}
              className="border-border text-muted-foreground hover:bg-muted"
              data-testid="pipeline-edit-board"
            >
              <Settings className="size-4" />
              {tBoards("editBoard")}
            </GatedButton>
            <GatedButton
              canAct={canCreateDeals}
              gateReason={tGate("reasons.createDeals")}
              disabled={!loaded || stages.length === 0}
              onClick={() => handleAddDeal()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              data-testid="pipeline-add-deal"
            >
              <Plus className="size-4" />
              {tBoards("addCard")}
            </GatedButton>
          </>
        }
      />

      {tabs}

      {!loaded ? (
        <BoardSkeleton />
      ) : (
        <>
          <PipelineAnalytics stages={stages} deals={shownDeals} />
          {onSourceFilter && (
            <div className="flex justify-end">
              <LeadSourceFilterSelect value={sourceFilter} onChange={onSourceFilter} />
            </div>
          )}
          {deals.length > 0 && shownDeals.length === 0 && sourceFilter !== "all" && (
            <SourceFilterEmpty source={sourceFilter} onClear={() => onSourceFilter?.("all")} />
          )}
          {stages.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-card/50 p-4 text-sm text-muted-foreground">
              {tBoards("noStages")}
            </p>
          ) : (
            <PipelineBoard
              stages={stages}
              deals={shownDeals}
              onDealMoved={handleDealMoved}
              onAddDeal={handleAddDeal}
              onEditDeal={handleEditDeal}
              columnMove={columnMove}
            />
          )}
        </>
      )}

      {canEditSettings && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={pipeline}
          stages={stages}
          onPipelinesChanged={onBoardsChanged}
          onDeleted={() => onBoardDeleted(pipelineId)}
          onStagesChanged={refreshStages}
        />
      )}

      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        deal={editingDeal}
        pipelineId={pipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />
    </div>
  );
}
