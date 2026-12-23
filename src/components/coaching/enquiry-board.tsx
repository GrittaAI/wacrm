"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { EnquiryCardData, EnquiryColumn } from "@/lib/coaching/enquiry-board";
import { hasDefaultName } from "@/lib/coaching/enquiry-stages";
import { cn } from "@/lib/utils";
import { BOARD_COLUMN_WIDTH } from "@/components/boards/board-layout";
import { EnquiryCard, type EnquiryCardActions } from "./enquiry-card";

export function EnquiryBoard({ actions: given }: { actions: EnquiryCardActions }) {
  const [active, setActive] = useState<EnquiryCardData | null>(null);
  // A drop can end in a click on the card; that shouldn't open it.
  const justDropped = useRef(false);
  const { onOpen: open } = given;
  const onOpen = useCallback(
    (card: EnquiryCardData) => {
      if (!justDropped.current) open(card);
    },
    [open],
  );
  const actions = useMemo<EnquiryCardActions>(() => ({ ...given, onOpen }), [given, onOpen]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Long-press on phones, so a swipe still scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const all = given.columns.flatMap((c) => c.cards);

  function onDragEnd(e: DragEndEvent) {
    setActive(null);
    justDropped.current = true;
    setTimeout(() => {
      justDropped.current = false;
    }, 300);
    const card = all.find((c) => c.dealId === String(e.active.id));
    const target = e.over ? String(e.over.id) : null;
    if (!card || !target || target === card.stageId) return;
    actions.onMove(card, target);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(e) => setActive(all.find((c) => c.dealId === String(e.active.id)) ?? null)}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActive(null)}
    >
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none max-md:scrollbar-none">
        {given.columns.map((column) => (
          <Column key={column.stage.id} column={column} actions={actions} />
        ))}
      </div>
      <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {active ? <EnquiryCard card={active} actions={actions} isOverlay /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({ column, actions }: { column: EnquiryColumn; actions: EnquiryCardActions }) {
  const t = useTranslations("Coaching.enquiries");
  const { setNodeRef, isOver } = useDroppable({ id: column.stage.id });
  const label = actions.stageName(column.stage);
  // A renamed built-in stage may no longer fit its built-in hint...
  // Won and Lost's hint says what the column shows, so it stays.
  const keepsHint = column.key === "won" || column.key === "lost" || hasDefaultName(column.stage);
  const hint = column.key && keepsHint ? t(`hints.${column.key}`) : null;

  return (
    <section
      aria-label={label}
      className={cn(BOARD_COLUMN_WIDTH, "flex snap-start flex-col rounded-xl border border-border bg-muted/30 p-3 lg:p-2.5")}
    >
      <header className="px-1 lg:px-0.5">
        {/* The count is plain text, as in the design. On a laptop the
            header is a little tighter (padding, gaps, 13px title) so a
            name like "Payment pending" stays on one line in six columns
            at 1440px with the menu open; a longer name still wraps. */}
        <div className="flex items-center gap-1.5 lg:gap-1">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full lg:size-2" style={{ backgroundColor: column.stage.color }} />
          <h2 className="min-w-0 break-words text-sm font-semibold leading-tight text-foreground lg:text-[13px]">{label}</h2>
          <span className="ml-auto shrink-0 pl-1 text-xs font-medium tabular-nums text-muted-foreground">
            {column.cards.length}
          </span>
        </div>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </header>
      <div
        ref={setNodeRef}
        className={cn(
          "mt-3 flex min-h-24 flex-1 flex-col gap-2 rounded-lg transition-colors",
          isOver && "bg-primary/5 outline-2 outline-offset-2 outline-dashed outline-primary",
        )}
      >
        {column.cards.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border py-8 text-xs text-muted-foreground">
            {actions.canAct ? t("dropHere") : t("emptyColumn")}
          </div>
        ) : (
          column.cards.map((card) =>
            actions.canAct ? (
              <DraggableCard key={card.dealId} card={card} actions={actions} />
            ) : (
              <EnquiryCard key={card.dealId} card={card} actions={actions} />
            ),
          )
        )}
      </div>
    </section>
  );
}

function DraggableCard({ card, actions }: { card: EnquiryCardData; actions: EnquiryCardActions }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.dealId });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      style={{ opacity: isDragging ? 0.35 : 1, touchAction: "manipulation" }}
    >
      <EnquiryCard card={card} actions={actions} />
    </div>
  );
}
