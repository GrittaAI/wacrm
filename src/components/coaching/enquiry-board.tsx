"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  DndContext,
  DragOverlay,
  useDroppable,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { BoardKeyboardSensor } from "@/lib/dnd/board-keyboard-sensor";
import { boardCardCollision, STAGE_LIST } from "@/lib/dnd/board-collision";
import type { EnquiryCardData, EnquiryColumn } from "@/lib/coaching/enquiry-board";
import { hasDefaultName } from "@/lib/coaching/enquiry-stages";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { BOARD_COLUMN_WIDTH } from "@/components/boards/board-layout";
import {
  BoardMouseSensor,
  BoardTouchSensor,
  ColumnDragProvider,
  ColumnGhost,
  COLUMN_HANDLE_ROOM,
  COLUMN_MOUSE_START,
  COLUMN_TOUCH_START,
  boardCollision,
  isColumnDrag,
  useBoardColumn,
  useColumnAnnouncements,
  useColumnOrder,
} from "@/components/boards/column-drag";
import {
  CardList,
  CardOverlay,
  SortableCard,
  boardAnnouncements,
  cardCursor,
  useCardDrag,
} from "@/components/boards/card-drag";
import type { CardMove } from "@/lib/pipelines/card-order";
import { EnquiryCard, type EnquiryCardActions } from "./enquiry-card";

/** Moving the board's columns (owners and admins). */
export interface ColumnMove {
  canMove: boolean;
  /** The new order (every stage id) and the stage that moved. */
  onReorder: (ids: string[], movedId: string) => void;
}

const NO_COLUMN_MOVE: ColumnMove = { canMove: false, onReorder: () => {} };
const CARD_DROP = { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" };

export function EnquiryBoard({ actions: given, columnMove = NO_COLUMN_MOVE }: { actions: EnquiryCardActions; columnMove?: ColumnMove }) {
  const [active, setActive] = useState<EnquiryCardData | null>(null);
  // Cards and columns land differently: a dropped column has no drop animation.
  const [lastKind, setLastKind] = useState<"card" | "column">("card");
  const reducedMotion = useReducedMotion();
  const cardById = useMemo(
    () => new Map(given.columns.flatMap((c) => c.cards).map((card) => [card.dealId, card])),
    [given.columns],
  );
  // Each stage's cards in the team's order (buildEnquiryBoard sorts by deals.position).
  const savedColumns = useMemo(
    () => Object.fromEntries(given.columns.map((c) => [c.stage.id, c.cards.map((card) => card.dealId)])),
    [given.columns],
  );
  const stageIds = useMemo(() => given.columns.map((c) => c.stage.id), [given.columns]);
  const { stageName, onMove } = given;
  const nameOf = useCallback(
    (stageId: string) => {
      const column = given.columns.find((c) => c.stage.id === stageId);
      return column ? stageName(column.stage) : "";
    },
    [given.columns, stageName],
  );
  const cardName = useCallback((id: string) => cardById.get(id)?.name ?? "", [cardById]);
  const onCardMove = useCallback(
    (move: CardMove) => {
      const card = cardById.get(move.dealId);
      if (card) onMove(card, move.toStageId, { beforeId: move.beforeId, afterId: move.afterId });
    },
    [cardById, onMove],
  );
  const cards = useCardDrag({ columns: savedColumns, onMove: onCardMove, cardName, stageName: nameOf, stageOrder: stageIds });
  // One rule for cards and columns: a 5px mouse move, or press and hold
  // 250ms on a phone so a swipe still scrolls the board. Keyboard, cards
  // only: on the card's name, Space picks it up, the arrow keys move it
  // (up and down in its stage, left and right to the next stage), Space
  // drops it; Enter still opens it.
  const sensors = useSensors(
    useSensor(BoardMouseSensor, { activationConstraint: COLUMN_MOUSE_START }),
    useSensor(BoardTouchSensor, { activationConstraint: COLUMN_TOUCH_START }),
    useSensor(BoardKeyboardSensor, cards.keyboard),
  );

  // A drop can end in a click on the card; that shouldn't open it.
  const { onOpen: open } = given;
  const { justDropped } = cards;
  const onOpen = useCallback(
    (card: EnquiryCardData) => {
      if (!justDropped()) open(card);
    },
    [justDropped, open],
  );
  const actions = useMemo<EnquiryCardActions>(() => ({ ...given, onOpen }), [given, onOpen]);

  // As saved, or as a card drag has moved them so far.
  const shown = useMemo(
    () =>
      given.columns.map((column) => ({
        ...column,
        cards: (cards.columns[column.stage.id] ?? []).flatMap((id) => {
          const card = cardById.get(id);
          return card ? [card] : [];
        }),
      })),
    [given.columns, cards.columns, cardById],
  );

  const columnAnnouncements = useColumnAnnouncements(nameOf);
  const announcements = useMemo(
    () => boardAnnouncements(columnAnnouncements, cards.announcements),
    [columnAnnouncements, cards.announcements],
  );
  const collision = useMemo(() => boardCollision(boardCardCollision), []);

  function onDragStart(e: DragStartEvent) {
    const column = isColumnDrag(e.active);
    setLastKind(column ? "column" : "card");
    setActive(column ? null : (cardById.get(String(e.active.id)) ?? null));
    cards.onDragStart(e);
  }

  function onDragOver(e: DragOverEvent) {
    cards.onDragOver(e);
  }

  function onDragEnd(e: DragEndEvent) {
    setActive(null);
    cards.onDragEnd(e);
  }

  function onDragCancel(e: DragCancelEvent) {
    setActive(null);
    cards.onDragCancel(e);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{ announcements, screenReaderInstructions: cards.screenReaderInstructions }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
    >
      <ColumnDragProvider stageIds={stageIds} canMove={columnMove.canMove} nameOf={nameOf} onReorder={columnMove.onReorder}>
        <Columns columns={shown} actions={actions} />
        <DragOverlay dropAnimation={lastKind === "column" || reducedMotion ? null : CARD_DROP} modifiers={cards.overlayModifiers}>
          {active ? (
            <CardOverlay heldBy={cards.heldBy}>
              <EnquiryCard card={active} actions={actions} isOverlay cursorClass={cardCursor(true)} />
            </CardOverlay>
          ) : null}
        </DragOverlay>
        <ColumnOverlay columns={shown} actions={actions} />
      </ColumnDragProvider>
    </DndContext>
  );
}

function Columns({ columns, actions }: { columns: EnquiryColumn[]; actions: EnquiryCardActions }) {
  const ordered = useColumnOrder(columns, columnId);
  return (
    <div data-board-scroll className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none max-md:scrollbar-none">
      {ordered.map((column) => (
        <Column key={column.stage.id} column={column} actions={actions} />
      ))}
    </div>
  );
}

const columnId = (c: EnquiryColumn) => c.stage.id;

/**
 * The lifted copy of a column that follows the pointer. Solid: the
 * column's own surface (muted at 30% over the page) mixed opaque, so
 * nothing under it shows through, in the dark and the light theme.
 */
function ColumnOverlay({ columns, actions }: { columns: EnquiryColumn[]; actions: EnquiryCardActions }) {
  return (
    <ColumnGhost className="flex flex-col bg-[color-mix(in_oklab,var(--muted)_30%,var(--background))] p-3 lg:p-2.5">
      {(stageId) => {
        const column = columns.find((c) => c.stage.id === stageId);
        if (!column) return null;
        return (
          <>
            <ColumnHeader column={column} actions={actions} />
            <div className="mt-3 flex flex-col gap-2">
              {column.cards.slice(0, 4).map((card) => (
                <EnquiryCard key={card.dealId} card={card} actions={actions} isOverlay cursorClass={cardCursor(actions.canAct)} />
              ))}
            </div>
          </>
        );
      }}
    </ColumnGhost>
  );
}

function ColumnHeader({ column, actions, handle }: { column: EnquiryColumn; actions: EnquiryCardActions; handle?: React.ReactNode }) {
  const t = useTranslations("Coaching.enquiries");
  const label = actions.stageName(column.stage);
  // A renamed built-in stage may no longer fit its built-in hint...
  // Won and Lost's hint says what the column shows, so it stays.
  const keepsHint = column.key === "won" || column.key === "lost" || hasDefaultName(column.stage);
  const hint = column.key && keepsHint ? t(`hints.${column.key}`) : null;
  return (
    // select-none: dragging across a header never selects its text.
    <header className="select-none px-1 lg:px-0.5">
      {/* The count is plain text, as in the design. On a laptop the
          header is a little tighter (padding, gaps, 13px title) so a
          name like "Payment pending" stays on one line in six columns
          at 1440px with the menu open; a longer name still wraps. */}
      <div className={cn("relative flex items-center gap-1.5 lg:gap-1", COLUMN_HANDLE_ROOM)}>
        {handle}
        <span aria-hidden className="size-2.5 shrink-0 rounded-full lg:size-2" style={{ backgroundColor: column.stage.color }} />
        <h2 className="min-w-0 break-words text-sm font-semibold leading-tight text-foreground lg:text-[13px]">{label}</h2>
        <span className="ml-auto shrink-0 pl-1 text-xs font-medium tabular-nums text-muted-foreground">
          {column.cards.length}
        </span>
      </div>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </header>
  );
}

function Column({ column, actions }: { column: EnquiryColumn; actions: EnquiryCardActions }) {
  const t = useTranslations("Coaching.enquiries");
  const { setNodeRef, isOver } = useDroppable({ id: column.stage.id, data: { type: STAGE_LIST } });
  const { setColumnNode, props: dragProps, className: dragClass, indicator, handle } = useBoardColumn(column.stage.id);
  const label = actions.stageName(column.stage);

  return (
    <section
      ref={setColumnNode}
      {...dragProps}
      aria-label={label}
      className={cn(BOARD_COLUMN_WIDTH, "flex snap-start flex-col rounded-xl border border-border bg-muted/30 p-3 lg:p-2.5", dragClass)}
    >
      {indicator}
      <ColumnHeader column={column} actions={actions} handle={handle} />
      <div
        ref={setNodeRef}
        data-card-stage-list={column.stage.id}
        className={cn(
          "mt-3 flex min-h-24 flex-1 flex-col gap-2 rounded-lg transition-colors",
          isOver && "bg-primary/5 outline-2 outline-offset-2 outline-dashed outline-primary",
        )}
      >
        <CardList ids={column.cards.map((card) => card.dealId)}>
          {column.cards.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border py-8 text-xs text-muted-foreground">
              {actions.canAct ? t("dropHere") : t("emptyColumn")}
            </div>
          ) : (
            column.cards.map((card) => (
              <SortableCard key={card.dealId} id={card.dealId} stageId={column.stage.id} canDrag={actions.canAct}>
                <EnquiryCard card={card} actions={actions} cursorClass={cardCursor(actions.canAct)} />
              </SortableCard>
            ))
          )}
        </CardList>
      </div>
    </section>
  );
}
