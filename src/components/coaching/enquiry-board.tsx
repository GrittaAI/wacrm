"use client";

import { useState } from "react";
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
import { cn } from "@/lib/utils";
import { EnquiryCard, type EnquiryCardActions } from "./enquiry-card";

export function EnquiryBoard({ actions }: { actions: EnquiryCardActions }) {
  const [active, setActive] = useState<EnquiryCardData | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Long-press on phones, so a swipe still scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const all = actions.columns.flatMap((c) => c.cards);

  function onDragEnd(e: DragEndEvent) {
    setActive(null);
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
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none">
        {actions.columns.map((column) => (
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
  const label = column.key ? t(`stages.${column.key}`) : column.stage.name;

  return (
    <section
      aria-label={label}
      className="flex w-[85vw] min-w-[248px] lg:min-w-[176px] max-w-[300px] shrink-0 snap-start flex-col rounded-xl border border-border bg-muted/30 p-3 lg:w-auto lg:max-w-none lg:flex-1 lg:basis-[240px] lg:shrink"
    >
      <header className="px-1">
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: column.stage.color }} />
          <h2 className="min-w-0 text-sm font-semibold leading-tight text-foreground">{label}</h2>
          <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
            {column.cards.length}
          </span>
        </div>
        {column.key && <p className="mt-0.5 text-xs text-muted-foreground">{t(`hints.${column.key}`)}</p>}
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
