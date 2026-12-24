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
}: PipelineBoardViewProps) {
  const t = useTranslations("Pipelines.page");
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

  const refreshDeals = useCallback(async () => {
    setDeals(await loadDeals());
    onCardsChanged?.();
  }, [loadDeals, onCardsChanged]);

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      // Optimistic update — board already animated; just persist.
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, stage_id: newStageId } : d)));
      const { error } = await createDataClient().from("deals").update({ stage_id: newStageId }).eq("id", dealId);
      if (error) {
        toast.error(t("toastFailedMoveDeal"));
        void refreshDeals();
      }
    },
    [refreshDeals, t],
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
          <PipelineAnalytics stages={stages} deals={deals} />
          {stages.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-card/50 p-4 text-sm text-muted-foreground">
              {tBoards("noStages")}
            </p>
          ) : (
            <PipelineBoard
              stages={stages}
              deals={deals}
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
