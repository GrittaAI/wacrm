"use client";

/**
 * Dragging cards on a board: up and down inside a stage, and across to
 * another stage at the spot where the card is let go. Shared by the
 * Opportunity board (coaching/enquiry-board.tsx) and every other board
 * (pipelines/pipeline-board.tsx), inside the same DndContext as the
 * column drag (column-drag.tsx).
 *
 * Who: anyone who can work the board's cards (agents and up). For a
 * view-only role a card is not draggable at all: no drag listeners, no
 * grab cursor, it only opens.
 *
 * How it starts, the same on both boards (the sensors live in
 * column-drag.tsx): a 5px mouse move; on a phone, press and hold 250ms,
 * so a swipe still scrolls the board; with the keyboard, focus a card,
 * Space picks it up, the arrow keys move it (up and down inside a
 * stage, left and right to the next stage), Space drops it, Escape puts
 * it back.
 *
 * While it is dragged, the board is drawn from `columns` here: the
 * stages' card ids as the drag has moved them so far (a card that
 * crosses into another stage moves into that stage's list; inside a
 * stage dnd-kit's sortable slides the others out of the way). On the
 * drop, the card's new neighbours are worked out (moveFromDrop) and
 * handed to `onMove`; the board shows the move at once and saves it
 * through move_deal (migration 076), which writes only the moved card.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  type Announcements,
  type DragCancelEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type ScreenReaderInstructions,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import { moveFromDrop, moveInColumns, stageOf, type CardMove } from "@/lib/pipelines/card-order";
import { isColumnDrag } from "./column-drag";

/** Keyboard sensor options: the arrow keys step to the next card or stage. */
export const CARD_KEYBOARD = { coordinateGetter: sortableKeyboardCoordinates } as const;

/** While a card is dragged the body carries this class (globals.css: grabbing cursor, no scroll snap). */
const DRAGGING_CLASS = "board-card-dragging";
/** A drop can end in a click on the card; for this long that click doesn't open it. */
const DROP_CLICK_GUARD_MS = 300;

type Columns = Record<string, string[]>;

interface UseCardDragArgs {
  /** Every stage's card ids, top to bottom, as the board shows them now. */
  columns: Columns;
  /** Called on a drop that changed the card's place. */
  onMove: (move: CardMove) => void;
  /** A card's name, for the screen reader. */
  cardName: (dealId: string) => string;
  /** A stage's name, for the screen reader. */
  stageName: (stageId: string) => string;
}

/**
 * The card half of a board's drag. Call the handlers from the board's
 * own DndContext handlers (they ignore column drags), draw the cards
 * from `columns`, and merge `announcements` with the columns' ones.
 */
export function useCardDrag({ columns: given, onMove, cardName, stageName }: UseCardDragArgs) {
  const t = useTranslations("Boards.cardMove");
  const [preview, setPreview] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Kept in refs too, so the screen reader lines (called by dnd-kit right
  // after the handlers) read the latest without waiting for a render.
  const previewRef = useRef<Columns | null>(null);
  const startRef = useRef<Columns | null>(null);
  const dropped = useRef(0);
  // The stage lists as the last drop left them, for the screen reader's "dropped" line.
  const droppedRef = useRef<Columns | null>(null);
  const givenRef = useRef(given);
  useEffect(() => {
    givenRef.current = given;
  });

  const show = useCallback((next: Columns | null) => {
    previewRef.current = next;
    setPreview(next);
  }, []);

  const finish = useCallback(() => {
    startRef.current = null;
    show(null);
    setActiveId(null);
    document.body.classList.remove(DRAGGING_CLASS);
  }, [show]);

  const onDragStart = useCallback(
    (e: DragStartEvent) => {
      if (isColumnDrag(e.active)) return;
      startRef.current = givenRef.current;
      droppedRef.current = null;
      show(givenRef.current);
      setActiveId(String(e.active.id));
      document.body.classList.add(DRAGGING_CLASS);
      if (typeof TouchEvent !== "undefined" && e.activatorEvent instanceof TouchEvent) {
        try {
          navigator.vibrate?.(15);
        } catch {
          // Not every phone lets a page buzz; the drag works the same.
        }
      }
    },
    [show],
  );

  // Crossing into another stage moves the card into that stage's list,
  // above or below the card it is over (or at the end of an empty list).
  const onDragOver = useCallback(
    (e: DragOverEvent) => {
      const cur = previewRef.current;
      if (isColumnDrag(e.active) || !cur || !e.over) return;
      const id = String(e.active.id);
      const overId = String(e.over.id);
      const from = stageOf(cur, id);
      const to = overId in cur ? overId : stageOf(cur, overId);
      if (!from || !to || from === to) return;
      let index = cur[to].length;
      if (!(overId in cur)) {
        const at = cur[to].indexOf(overId);
        const dragged = e.active.rect.current.translated;
        const below = !!dragged && dragged.top + dragged.height / 2 > e.over.rect.top + e.over.rect.height / 2;
        index = at + (below ? 1 : 0);
      }
      show(moveInColumns(cur, id, to, index));
    },
    [show],
  );

  const onDragEnd = useCallback(
    (e: DragEndEvent) => {
      if (isColumnDrag(e.active)) return;
      dropped.current = Date.now();
      const start = startRef.current;
      const cur = previewRef.current;
      const id = String(e.active.id);
      let final: Columns | null = null;
      if (start && cur && e.over) {
        final = cur;
        const overId = String(e.over.id);
        const stage = stageOf(cur, id);
        // Inside a stage the sortable shows the new place; make it so.
        if (stage && overId !== id && cur[stage].includes(overId)) {
          final = moveInColumns(cur, id, stage, cur[stage].indexOf(overId));
        }
      }
      const move = start && final ? moveFromDrop(start, final, id) : null;
      droppedRef.current = final ?? start;
      finish();
      if (move) onMove(move);
    },
    [finish, onMove],
  );

  const onDragCancel = useCallback(
    (e: DragCancelEvent) => {
      if (isColumnDrag(e.active)) return;
      dropped.current = Date.now();
      finish();
    },
    [finish],
  );

  /** Whether a drop just ended (its trailing click shouldn't open the card). */
  const justDropped = useCallback(() => Date.now() - dropped.current < DROP_CLICK_GUARD_MS, []);

  // Where the card is (or lands): inside its stage the sortable puts it
  // in the place of the card it is over; across stages the preview list
  // already has it (onDragOver runs before these lines are read).
  const placeOf = useCallback((id: string, overId: string | null) => {
    const cur = previewRef.current ?? droppedRef.current ?? givenRef.current;
    const stage = stageOf(cur, id);
    if (!stage) return null;
    const list = cur[stage];
    const at = overId && overId !== id && list.includes(overId) ? list.indexOf(overId) : list.indexOf(id);
    return { stage, position: at + 1, total: list.length };
  }, []);

  const announcements = useMemo<Announcements>(() => {
    const where = (id: string, overId: string | null, line: "over" | "dropped") => {
      const place = placeOf(id, overId);
      return place
        ? t(line, { card: cardName(id), stage: stageName(place.stage), position: place.position, total: place.total })
        : undefined;
    };
    return {
      onDragStart: ({ active }) => t("pickedUp", { card: cardName(String(active.id)) }),
      // Not at the very start (the card is over its own place): the
      // "picked up" line would be cut off by a "still in its place" one.
      onDragOver: ({ active, over }) =>
        over && String(over.id) === String(active.id) && previewRef.current === startRef.current
          ? undefined
          : where(String(active.id), over ? String(over.id) : null, "over"),
      // The drop's own lists (kept by onDragEnd) already have the card in its place.
      onDragEnd: ({ active, over }) =>
        over ? where(String(active.id), null, "dropped") : t("cancelled", { card: cardName(String(active.id)) }),
      onDragCancel: ({ active }) => t("cancelled", { card: cardName(String(active.id)) }),
    };
  }, [cardName, placeOf, stageName, t]);

  const screenReaderInstructions = useMemo<ScreenReaderInstructions>(() => ({ draggable: t("instructions") }), [t]);

  return {
    /** The cards to draw, per stage: the drag's preview while one is on. */
    columns: preview ?? given,
    /** The card being dragged, if any. */
    activeId,
    onDragStart,
    onDragOver,
    onDragEnd,
    onDragCancel,
    justDropped,
    announcements,
    screenReaderInstructions,
  };
}

/** One set of screen reader lines for a board: the columns' for column drags, the cards' for card drags. */
export function boardAnnouncements(columns: Announcements, cards: Announcements): Announcements {
  return {
    onDragStart: (a) => (isColumnDrag(a.active) ? columns.onDragStart(a) : cards.onDragStart(a)),
    onDragMove: (a) => (isColumnDrag(a.active) ? columns.onDragMove?.(a) : cards.onDragMove?.(a)),
    onDragOver: (a) => (isColumnDrag(a.active) ? columns.onDragOver(a) : cards.onDragOver(a)),
    onDragEnd: (a) => (isColumnDrag(a.active) ? columns.onDragEnd(a) : cards.onDragEnd(a)),
    onDragCancel: (a) => (isColumnDrag(a.active) ? columns.onDragCancel(a) : cards.onDragCancel(a)),
  };
}

/**
 * The cursor a card shows: the open hand for anyone who can drag it
 * (closed while dragging, from globals.css), the plain arrow for a
 * view-only role, who can only open it.
 */
export function cardCursor(canDrag: boolean): string {
  return canDrag ? "cursor-grab" : "cursor-default";
}

/** A stage's list of cards: lets them slide up and down around a dragged one. */
export function CardList({ ids, children }: { ids: string[]; children: ReactNode }) {
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  );
}

/**
 * One card on a board. Draggable when `canDrag` (the grab cursor, and
 * the hand-over to the keyboard: Space on the card picks it up, while
 * Enter or Space on a button inside it still works that button); for a
 * view-only role a plain wrapper.
 */
export function SortableCard({
  id,
  stageId,
  canDrag,
  children,
}: {
  id: string;
  stageId: string;
  canDrag: boolean;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    data: { type: "card", stageId },
    disabled: !canDrag,
    // The boards' tests and screen readers know a card as "draggable".
    attributes: { roleDescription: "draggable" },
  });
  const ref = useCallback(
    (el: HTMLElement | null) => {
      setNodeRef(el);
      setActivatorNodeRef(el);
    },
    [setActivatorNodeRef, setNodeRef],
  );
  if (!canDrag) {
    return (
      <div ref={ref} data-card-id={id}>
        {children}
      </div>
    );
  }
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
    // Swipes still scroll the board; a press-and-hold starts the drag.
    touchAction: "manipulation",
  };
  return (
    <div
      ref={ref}
      {...listeners}
      {...attributes}
      data-card-id={id}
      data-card-draggable=""
      data-dragging={isDragging ? "" : undefined}
      className={cn(
        cardCursor(true),
        "select-none rounded-xl [-webkit-touch-callout:none]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      )}
      style={style}
    >
      {children}
    </div>
  );
}
