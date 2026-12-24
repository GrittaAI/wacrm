"use client";

import { type RefObject, useCallback, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createDataClient } from "@/lib/data/client";
import { saveStageOrder } from "@/lib/pipelines/reorder-stages";
import { placeOf, sameOrder } from "@/lib/pipelines/stage-order";
import {
  createStageOrderQueue,
  type StageOrderGuard,
  type StageOrderOutcome,
  type StageOrderQueue,
} from "@/lib/pipelines/stage-order-queue";

interface UseStageReorderArgs {
  /** The board; null while it isn't made yet (nothing can move then). */
  pipelineId: string | null;
  /** Every stage id, left to right as the board shows them now. */
  currentIds: () => string[];
  /** Show this order at once (optimistic), before it is saved. */
  apply: (ids: string[]) => void;
  /** Load the board again (another change got there first). */
  reload: () => void;
  nameOf: (stageId: string) => string;
  /**
   * Shared with the board's refresh, which keeps the stage order on
   * screen when a move happened (or a save was on its way) while it
   * was loading.
   */
  guard: RefObject<StageOrderGuard>;
}

// Phones: the toast's Undo is a fingertip-sized target like every other tap.
const UNDO_CLASSES = { actionButton: "max-md:h-11! max-md:min-w-11! max-md:px-4!" };

/**
 * Moving a board's columns: shows the new order straight away, saves it
 * for the whole team in one call, and says so with an Undo. Saves go
 * one after another, so quick moves land in the order they were made.
 * If a save fails the board goes back to the last saved order and says
 * that too.
 */
export function useStageReorder({ pipelineId, currentIds, apply, reload, nameOf, guard }: UseStageReorderArgs) {
  const t = useTranslations("Boards.stageMove");

  // Read through refs so the queue (made once) always uses the latest.
  const latest = useRef({ pipelineId, apply });
  useEffect(() => {
    latest.current = { pipelineId, apply };
  });

  const queueRef = useRef<StageOrderQueue | null>(null);
  const queue = useCallback(() => {
    queueRef.current ??= createStageOrderQueue({
      guard: guard.current,
      apply: (ids) => latest.current.apply(ids),
      save: async (ids) => {
        const board = latest.current.pipelineId;
        if (!board) return { message: "no board" };
        return saveStageOrder(createDataClient(), board, ids);
      },
    });
    return queueRef.current;
  }, [guard]);

  // The last move's toast: a new move takes its Undo away.
  const moveToast = useRef<string | number | null>(null);
  const dismissMoveToast = useCallback(() => {
    if (moveToast.current !== null) toast.dismiss(moveToast.current);
    moveToast.current = null;
  }, []);

  const onFailure = useCallback(
    (outcome: Extract<StageOrderOutcome, { status: "failed" }>, message: string, alwaysReload: boolean) => {
      toast.error(message);
      // The stage list changed under us (someone added or deleted one): show what's there now.
      if (alwaysReload || outcome.error.code === "22023") reload();
    },
    [reload],
  );

  const undo = useCallback(
    async (previous: string[], moved: string[]) => {
      const before = currentIds();
      // Another move came after this one: its Undo no longer applies.
      if (!sameOrder(before, moved)) return;
      dismissMoveToast();
      const outcome = await queue().push(previous, before);
      if (outcome.status === "failed") onFailure(outcome, t("undoFailed"), true);
      else if (outcome.status === "saved" && outcome.latest) toast.success(t("undone"));
    },
    [currentIds, dismissMoveToast, onFailure, queue, t],
  );

  const reorder = useCallback(
    async (ids: string[], movedId: string) => {
      const before = currentIds();
      if (!pipelineId || sameOrder(before, ids)) return;
      dismissMoveToast();
      const outcome = await queue().push(ids, before);
      const stage = nameOf(movedId);
      if (outcome.status === "failed") {
        onFailure(outcome, t("failed", { stage }), false);
        return;
      }
      // A newer move or undo tells its own story.
      if (outcome.status !== "saved" || !outcome.latest) return;
      const place = placeOf(ids, movedId);
      const message =
        place.kind === "first" ? t("movedFirst", { stage }) : t("movedAfter", { stage, other: nameOf(place.afterId) });
      const id = toast.success(message, {
        action: { label: t("undo"), onClick: () => void undo(before, ids) },
        classNames: UNDO_CLASSES,
        duration: 6000,
        onDismiss: () => {
          if (moveToast.current === id) moveToast.current = null;
        },
        onAutoClose: () => {
          if (moveToast.current === id) moveToast.current = null;
        },
      });
      moveToast.current = id;
    },
    [currentIds, dismissMoveToast, nameOf, onFailure, pipelineId, queue, t, undo],
  );

  /** Resolves once every move made so far has been saved (or failed), or after ~10s if a save hangs. */
  const settled = useCallback(() => queue().settled(), [queue]);

  return { reorder, settled };
}
