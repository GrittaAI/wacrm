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

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import {
  type Announcements,
  type DragCancelEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type KeyboardSensorOptions,
  type Modifier,
  type ScreenReaderInstructions,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import {
  keyboardStep,
  moveFromDrop,
  moveInColumns,
  stageOf,
  type CardKeyDirection,
  type CardMove,
} from "@/lib/pipelines/card-order";
import { detachBoardKeyboardSensors } from "@/lib/dnd/board-keyboard-sensor";
import { isColumnDrag } from "./column-drag";

/** The arrow keys, by KeyboardEvent.code. */
const ARROWS: Record<string, CardKeyDirection> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
/** The space between two cards in a stage (the lists' gap-2), for "below the last card". */
const CARD_ROW_GAP = 8;
/**
 * Space picks a card up (Enter still opens it, as on any button); Space
 * or Enter drops it; Escape or Tab puts it back (Tab would otherwise move
 * the focus away while the card is still held, and the held card would
 * swallow the arrows and Space in whatever field has the focus).
 */
const CARD_KEYBOARD_CODES = { start: ["Space"], cancel: ["Escape", "Tab"], end: ["Space", "Enter"] };

/** While a card is dragged the body carries this class (globals.css: grabbing cursor, no scroll snap). */
const DRAGGING_CLASS = "board-card-dragging";
/** A drop can end in a click on the card; for this long that click doesn't open it. */
const DROP_CLICK_GUARD_MS = 300;

type Columns = Record<string, string[]>;
/** How a dragged card is held. */
export type CardHold = "keyboard" | "pointer";

interface UseCardDragArgs {
  /** Every stage's card ids, top to bottom, as the board shows them now. */
  columns: Columns;
  /** Called on a drop that changed the card's place. */
  onMove: (move: CardMove) => void;
  /** A card's name, for the screen reader. */
  cardName: (dealId: string) => string;
  /** A stage's name, for the screen reader. */
  stageName: (stageId: string) => string;
  /** The stages left to right as the board shows them (the keyboard's left and right). */
  stageOrder: readonly string[];
}

/**
 * The card half of a board's drag. Call the handlers from the board's
 * own DndContext handlers (they ignore column drags), draw the cards
 * from `columns`, and merge `announcements` with the columns' ones.
 */
export function useCardDrag({ columns: given, onMove, cardName, stageName, stageOrder }: UseCardDragArgs) {
  const t = useTranslations("Boards.cardMove");
  const [preview, setPreview] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // How the card is held: with the keyboard it gets the stronger lifted look (CardOverlay).
  const [heldBy, setHeldBy] = useState<CardHold | null>(null);
  // Kept in refs too, so the screen reader lines (called by dnd-kit right
  // after the handlers) read the latest without waiting for a render.
  const previewRef = useRef<Columns | null>(null);
  const startRef = useRef<Columns | null>(null);
  const dropped = useRef(0);
  // The stage lists as the last drop left them, for the screen reader's "dropped" line.
  const droppedRef = useRef<Columns | null>(null);
  const givenRef = useRef(given);
  const stageOrderRef = useRef(stageOrder);
  // Whether the card has been over anything but its own place yet (the
  // screen reader's first "over" line would cut off "picked up").
  const leftStartRef = useRef(false);
  useEffect(() => {
    givenRef.current = given;
    stageOrderRef.current = stageOrder;
  });

  // A board that goes away while a card is held with the keyboard (a
  // click on a menu link or another board's tab): dnd-kit leaves the
  // keyboard drag listening, so end it here, silently, before it can
  // swallow keys elsewhere or drop the card on a board that's gone.
  // detachBoardKeyboardSensors() ends every board keyboard drag, not just
  // this board's. That's right because only one board is mounted at a
  // time: boards/page.tsx shows either Opportunity or one other board, and
  // switching boards or screens unmounts the old one first (and a new
  // board has no keyboard drag until a card is picked up there). If two
  // boards ever share a screen, keep the sensor per board and detach only
  // that board's.
  useEffect(
    () => () => {
      detachBoardKeyboardSensors();
      document.body.classList.remove(DRAGGING_CLASS);
    },
    [],
  );

  const show = useCallback((next: Columns | null) => {
    previewRef.current = next;
    setPreview(next);
  }, []);

  const finish = useCallback(() => {
    startRef.current = null;
    show(null);
    setActiveId(null);
    setHeldBy(null);
    document.body.classList.remove(DRAGGING_CLASS);
  }, [show]);

  const onDragStart = useCallback(
    (e: DragStartEvent) => {
      if (isColumnDrag(e.active)) return;
      startRef.current = givenRef.current;
      droppedRef.current = null;
      leftStartRef.current = false;
      show(givenRef.current);
      setActiveId(String(e.active.id));
      setHeldBy(typeof KeyboardEvent !== "undefined" && e.activatorEvent instanceof KeyboardEvent ? "keyboard" : "pointer");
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
      // Back over its own place later is said, like any other place.
      onDragOver: ({ active, over }) => {
        const own = !!over && String(over.id) === String(active.id) && previewRef.current === startRef.current;
        if (own && !leftStartRef.current) return undefined;
        leftStartRef.current = true;
        return where(String(active.id), over ? String(over.id) : null, "over");
      },
      // The drop's own lists (kept by onDragEnd) already have the card in its place.
      onDragEnd: ({ active, over }) =>
        over ? where(String(active.id), null, "dropped") : t("cancelled", { card: cardName(String(active.id)) }),
      onDragCancel: ({ active }) => t("cancelled", { card: cardName(String(active.id)) }),
    };
  }, [cardName, placeOf, stageName, t]);

  const screenReaderInstructions = useMemo<ScreenReaderInstructions>(() => ({ draggable: t("instructions") }), [t]);

  // The arrow keys (dnd-kit's multiple-containers way): up and down step
  // to the next place inside the card's own stage and never onto a
  // stage's drop area, so they can't move the card to another stage;
  // left and right go into the stage next to it, at the place nearest
  // the card's height (lib/pipelines/card-order.ts keyboardStep). The
  // returned point is where the dragged card's top-left goes; the
  // board's collision rule then finds the card it is over.
  const keyboardCoordinates = useCallback<KeyboardCoordinateGetter>((event, { context }) => {
    const dir = ARROWS[event.code];
    if (!dir) return undefined;
    event.preventDefault();
    const { active, over, collisionRect, droppableRects } = context;
    if (!active || !collisionRect || isColumnDrag(active)) return undefined;
    const rectOf = (id: string) => droppableRects.get(id) ?? null;
    const step = keyboardStep(
      previewRef.current ?? givenRef.current,
      stageOrderRef.current,
      String(active.id),
      over ? String(over.id) : null,
      dir,
      (id) => {
        const r = rectOf(id);
        return r ? r.top + r.height / 2 : null;
      },
      collisionRect.top + collisionRect.height / 2,
    );
    if (!step) return undefined;
    if (step.kind === "place") {
      const r = rectOf(step.overId);
      if (!r) return undefined;
      // Level with that card's top (up) or bottom (down), as dnd-kit's own sortable keys do.
      return { x: r.left, y: step.dir === "up" ? r.top : r.top + r.height - collisionRect.height };
    }
    if (step.beforeCardId) {
      // Level with the card it goes above, a pixel higher, so it lands above it.
      const r = rectOf(step.beforeCardId);
      if (!r) return undefined;
      return { x: r.left, y: r.top + r.height / 2 - collisionRect.height / 2 - 1 };
    }
    if (step.lastCardId) {
      // Below the stage's last card.
      const r = rectOf(step.lastCardId);
      if (!r) return undefined;
      return { x: r.left, y: r.top + r.height + CARD_ROW_GAP };
    }
    // An empty stage: its drop area.
    const r = rectOf(step.stageId);
    return r ? { x: r.left, y: r.top } : undefined;
  }, []);
  // The lifted copy never goes higher than the top of the card list it
  // is over, so the stage's name, total and hint stay readable while a
  // card is dragged to the top of a stage. Only the drawing: where the
  // card lands still follows the pointer (the board's own collision
  // rule), so dropping it high above the first card still puts it first.
  const keepBelowStageHeader = useCallback<Modifier>(({ transform, draggingNodeRect, active }) => {
    if (!active || !draggingNodeRect || isColumnDrag(active)) return transform;
    const stage = stageOf(previewRef.current ?? givenRef.current, String(active.id));
    if (!stage) return transform;
    const list = document.querySelector(`[data-card-stage-list="${stage}"]`);
    if (!list) return transform;
    const minY = list.getBoundingClientRect().top - draggingNodeRect.top;
    return transform.y < minY ? { ...transform, y: minY } : transform;
  }, []);
  const overlayModifiers = useMemo(() => [keepBelowStageHeader], [keepBelowStageHeader]);

  const keyboard = useMemo<KeyboardSensorOptions>(
    () => ({ coordinateGetter: keyboardCoordinates, keyboardCodes: CARD_KEYBOARD_CODES }),
    [keyboardCoordinates],
  );

  return {
    /** The cards to draw, per stage: the drag's preview while one is on. */
    columns: preview ?? given,
    /** The card being dragged, if any. */
    activeId,
    /** How it is held (keyboard or pointer), for CardOverlay. */
    heldBy,
    /** For the board's DragOverlay: keeps the lifted copy below the stage header. */
    overlayModifiers,
    onDragStart,
    onDragOver,
    onDragEnd,
    onDragCancel,
    justDropped,
    announcements,
    screenReaderInstructions,
    /** Options for the board's KeyboardSensor (cards only; columns have their own handle). */
    keyboard,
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
 * The lifted copy of a card that follows the pointer (inside the board's
 * DragOverlay). Opaque (a solid page-coloured backing under the card's
 * own surface, which on other boards is see-through), with a deep shadow
 * and a primary ring, so it reads as picked up in the dark and the light
 * theme. Held with the keyboard, the ring is wider and offset from the
 * card, stronger than the plain focus ring, so a keyboard user can see
 * which card they are carrying while it sits exactly in its new place.
 */
export function CardOverlay({ heldBy, children }: { heldBy: CardHold | null; children: ReactNode }) {
  return (
    <div
      data-card-overlay=""
      data-held-by={heldBy ?? undefined}
      className={cn(
        "rounded-xl bg-background shadow-2xl shadow-black/30",
        heldBy === "keyboard"
          ? "ring-4 ring-primary ring-offset-2 ring-offset-background"
          : "ring-2 ring-primary/70",
      )}
    >
      {children}
    </div>
  );
}

/** What a draggable card's own main button needs (see useCardActivator). */
interface CardActivator {
  ref: (el: HTMLElement | null) => void;
  /** The keyboard start (Space) and the screen reader's role and hints. */
  props: Record<string, unknown>;
}

const CardActivatorContext = createContext<CardActivator | null>(null);

/**
 * For a card's own main button (DealCard's button, the Opportunity card's
 * name): spread `props` and set `ref` on it, and it becomes the card's
 * one keyboard stop and drag handle for the keyboard: Space picks the
 * card up, Enter still opens it. null outside a draggable card (a view
 * -only role, the drag overlay), where the button is a plain button.
 * Merge your own onKeyDown with `cardButtonKeys`.
 */
export function useCardActivator(): CardActivator | null {
  return useContext(CardActivatorContext);
}

/**
 * The main button's key handlers with the card's: dnd-kit's keyboard
 * start on keydown, and a Space keyup that doesn't also click the button
 * (that would open the card the moment it is picked up or dropped).
 */
export function cardButtonKeys(
  activator: CardActivator | null,
  own?: { onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void },
) {
  if (!activator) return own?.onKeyDown ? { onKeyDown: own.onKeyDown } : {};
  const start = activator.props.onKeyDown as ((e: ReactKeyboardEvent<HTMLElement>) => void) | undefined;
  return {
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      start?.(e);
      own?.onKeyDown?.(e);
    },
    onKeyUp: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key === " ") e.preventDefault();
    },
  };
}

/**
 * One card on a board. Draggable when `canDrag`: the whole card takes a
 * press (a 5px mouse move, or press and hold on a phone) and the card's
 * own main button is its keyboard handle (useCardActivator), so the card
 * is one tab stop and no button sits inside another. For a view-only
 * role a plain wrapper.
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
  // The pointer starts go on the whole card; the keyboard start, and
  // the role and hints (aria-roledescription, aria-describedby,
  // aria-pressed while dragged), on its main button, which is already
  // a button (dnd-kit's own role="button" and tabIndex are left off).
  const { onKeyDown, ...pointer } = (listeners ?? {}) as Record<string, unknown>;
  const { role: _role, tabIndex: _tabIndex, ...aria } = attributes; // eslint-disable-line @typescript-eslint/no-unused-vars
  const activator: CardActivator | null = canDrag
    ? { ref: setActivatorNodeRef, props: { ...aria, onKeyDown, "data-card-main": "" } }
    : null;
  if (!canDrag) {
    // select-none as on draggable cards: a press-and-move on a view-only
    // card doesn't paint its text blue. Its name and buttons still click.
    return (
      <div ref={setNodeRef} data-card-id={id} className="select-none [-webkit-touch-callout:none]">
        {children}
      </div>
    );
  }
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    // Swipes still scroll the board; a press-and-hold starts the drag.
    touchAction: "manipulation",
  };
  return (
    <div
      ref={setNodeRef}
      {...pointer}
      data-card-id={id}
      data-card-draggable=""
      data-dragging={isDragging ? "" : undefined}
      className={cn(cardCursor(true), "relative select-none rounded-xl [-webkit-touch-callout:none]")}
      style={style}
    >
      {/* While the card is dragged its own place is the drop spot: an
          empty dashed outline the card's size, with no text, while the
          lifted copy (CardOverlay) follows the pointer. The card stays
          underneath, see-through, so it keeps its size and its focus
          (the keyboard drag and the screen reader need the button). */}
      <div className={isDragging ? "opacity-0" : undefined}>
        <CardActivatorContext.Provider value={activator}>{children}</CardActivatorContext.Provider>
      </div>
      {isDragging && (
        <div
          aria-hidden
          data-card-placeholder=""
          className="pointer-events-none absolute inset-0 rounded-xl border-2 border-dashed border-primary bg-primary/10"
        />
      )}
    </div>
  );
}
