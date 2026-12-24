"use client";

import { useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createDataClient } from "@/lib/data/client";
import { saveStageOrder } from "@/lib/pipelines/reorder-stages";
import { placeOf, sameOrder } from "@/lib/pipelines/stage-order";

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
}

// Phones: the toast's Undo is a fingertip-sized target like every other tap.
const UNDO_CLASSES = { actionButton: "max-md:h-11! max-md:min-w-11! max-md:px-4!" };

/**
 * Moving a board's columns: shows the new order straight away, saves it
 * for the whole team in one call, and says so with an Undo. If the save
 * fails the board goes back as it was and says that too.
 */
export function useStageReorder({ pipelineId, currentIds, apply, reload, nameOf }: UseStageReorderArgs) {
  const t = useTranslations("Boards.stageMove");
  // A newer move or undo makes an older one's late answer irrelevant.
  const seq = useRef(0);

  const save = useCallback(
    async (ids: string[]) => {
      if (!pipelineId) return { message: "no board" };
      return saveStageOrder(createDataClient(), pipelineId, ids);
    },
    [pipelineId],
  );

  const undo = useCallback(
    async (previous: string[], moved: string[]) => {
      const mine = ++seq.current;
      apply(previous);
      const error = await save(previous);
      if (mine !== seq.current) return;
      if (error) {
        apply(moved);
        toast.error(t("undoFailed"));
        reload();
        return;
      }
      toast.success(t("undone"));
    },
    [apply, reload, save, t],
  );

  return useCallback(
    async (ids: string[], movedId: string) => {
      const before = currentIds();
      if (!pipelineId || sameOrder(before, ids)) return;
      const mine = ++seq.current;
      apply(ids);
      const error = await save(ids);
      if (mine !== seq.current) return;
      const stage = nameOf(movedId);
      if (error) {
        apply(before);
        toast.error(t("failed", { stage }));
        // The stage list changed under us (someone added or deleted one): show what's there now.
        if (error.code === "22023") reload();
        return;
      }
      const place = placeOf(ids, movedId);
      const message =
        place.kind === "first" ? t("movedFirst", { stage }) : t("movedAfter", { stage, other: nameOf(place.afterId) });
      toast.success(message, {
        action: { label: t("undo"), onClick: () => void undo(before, ids) },
        classNames: UNDO_CLASSES,
        duration: 6000,
      });
    },
    [apply, currentIds, nameOf, pipelineId, reload, save, t, undo],
  );
}
