"use client";

/**
 * Moving a board's stage columns by dragging them, shared by the
 * Opportunity board (coaching/enquiry-board.tsx) and every other board
 * (pipelines/pipeline-board.tsx).
 *
 * Who: owners and admins (`canMove`); for everyone else nothing here is
 * draggable and the board works as before.
 *
 * How the two drags share one DndContext:
 *   - each card is a draggable with no data; each column is a draggable
 *     with data { type: "column" } (useBoardColumn below);
 *   - a press on a card is taken by the card's own listener first (React
 *     events bubble from the card to its column, and dnd-kit lets only
 *     the first draggable claim an event), so it never starts a column
 *     drag; a press anywhere else on the column starts one;
 *   - the sensors below decide, per kind, how a drag starts: cards keep
 *     what each board had, columns start after a 5px mouse move or a
 *     250ms press-and-hold on a phone (a quick swipe still scrolls);
 *   - a column drag never targets the cards' drop areas
 *     (boardCollision), and where it lands is worked out from the
 *     pointer and the columns on screen (dropTargetAt), shown as an
 *     accent line on that side of a column.
 *
 * Keyboard: each column has a handle (hidden until focused) in its
 * header: Space picks the stage up, the arrow keys move it, Space drops
 * it, Escape puts it back. A screen reader hears each step.
 *
 * The lifted copy of a column (ColumnGhost) is drawn here, not in
 * dnd-kit's DragOverlay: it is portalled to <body> and placed from the
 * same pointer/finger position that decides the drop, at the offset
 * where the column was grabbed, so it stays under the pointer while the
 * board auto-scrolls, whatever the page around it does.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import {
  defaultAnnouncements,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useDndMonitor,
  useDraggable,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DraggableNode,
} from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  dropTargetAt,
  isNearBoard,
  moveId,
  sameOrder,
  shownDropTarget,
  stepId,
  type DropTarget,
} from "@/lib/pipelines/stage-order";

// ---------------------------------------------------------------------------
// Ids, kinds and sensors
// ---------------------------------------------------------------------------

const COLUMN_PREFIX = "column:";
export const columnDragId = (stageId: string) => `${COLUMN_PREFIX}${stageId}`;

type DragKind = "card" | "column";

function kindOf(active: Pick<DraggableNode, "data"> | Pick<Active, "data"> | null | undefined): DragKind {
  return active?.data.current?.type === "column" ? "column" : "card";
}

/** Whether a drag (active) is a column, not a card. */
export function isColumnDrag(active: Pick<Active, "data"> | null | undefined): boolean {
  return kindOf(active) === "column";
}

/**
 * The stage id of a column drag; null for anything else. (A card's
 * data names its stage too, so the kind has to be checked: a card drag
 * must never start the column drag's lifted copy or move a column.)
 */
export function columnStageId(active: Pick<Active, "data"> | null | undefined): string | null {
  if (!isColumnDrag(active)) return null;
  const id = active?.data.current?.stageId;
  return typeof id === "string" ? id : null;
}

/**
 * Presses that start on a control inside a column (a button, a link, a
 * field) never move the column, so they work as they always did. The
 * column's own keyboard handle is the exception.
 */
const CONTROL = 'button, a[href], input, select, textarea, label, [role="button"], [role="menuitem"], [contenteditable="true"], [data-no-column-drag]';
function startsOnControl(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  const hit = el?.closest(CONTROL);
  return !!hit && !hit.hasAttribute("data-column-handle");
}

type BaseHandler<O> = (event: any, options: O) => boolean; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A sensor's activator that only starts drags of the given kinds. */
function gate<O>(base: BaseHandler<O>, kinds: readonly DragKind[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (event: any, options: O, context?: { active: DraggableNode }): boolean => {
    const kind = kindOf(context?.active);
    if (!kinds.includes(kind)) return false;
    if (kind === "column" && startsOnControl(event?.nativeEvent?.target ?? null)) return false;
    return base(event, options);
  };
}

/** Pointer sensor for cards only (the ordinary boards' card drag). */
export class CardPointerSensor extends PointerSensor {
  static activators = [{ eventName: "onPointerDown" as const, handler: gate(PointerSensor.activators[0].handler, ["card"]) }];
}
/** Mouse sensor for columns only. */
export class ColumnMouseSensor extends MouseSensor {
  static activators = [{ eventName: "onMouseDown" as const, handler: gate(MouseSensor.activators[0].handler, ["column"]) }];
}
/** Touch sensor for columns only. */
export class ColumnTouchSensor extends TouchSensor {
  static activators = [{ eventName: "onTouchStart" as const, handler: gate(TouchSensor.activators[0].handler, ["column"]) }];
}
/** Mouse sensor for cards and columns (same start rule for both). */
export class BoardMouseSensor extends MouseSensor {
  static activators = [{ eventName: "onMouseDown" as const, handler: gate(MouseSensor.activators[0].handler, ["card", "column"]) }];
}
/** Touch sensor for cards and columns (same press-and-hold for both). */
export class BoardTouchSensor extends TouchSensor {
  static activators = [{ eventName: "onTouchStart" as const, handler: gate(TouchSensor.activators[0].handler, ["card", "column"]) }];
}

/** Column drags: start after a small move (so clicks still work). */
export const COLUMN_MOUSE_START = { distance: 5 } as const;
/** Column drags on a phone: press and hold, so a quick swipe still scrolls. */
export const COLUMN_TOUCH_START = { delay: 250, tolerance: 6 } as const;

/**
 * Collision detection for a board: a card drag uses the board's own rule
 * on the stages' drop areas; a column drag targets none of them (where
 * it lands comes from the pointer, see ColumnDragProvider).
 */
export function boardCollision(cards: CollisionDetection): CollisionDetection {
  return (args) => (isColumnDrag(args.active) ? [] : cards(args));
}

/** Screen reader lines for drags: plain words for columns, dnd-kit's own for cards. */
export function useColumnAnnouncements(nameOf: (stageId: string) => string): Announcements {
  const t = useTranslations("Boards.stageMove");
  return useMemo<Announcements>(
    () => ({
      onDragStart: (a) => {
        const id = columnStageId(a.active);
        return id ? t("pickedUpPointer", { stage: nameOf(id) }) : defaultAnnouncements.onDragStart(a);
      },
      onDragMove: (a) => (isColumnDrag(a.active) ? undefined : defaultAnnouncements.onDragMove?.(a)),
      onDragOver: (a) => (isColumnDrag(a.active) ? undefined : defaultAnnouncements.onDragOver(a)),
      onDragEnd: (a) => {
        const id = columnStageId(a.active);
        return id ? t("droppedPointer", { stage: nameOf(id) }) : defaultAnnouncements.onDragEnd(a);
      },
      onDragCancel: (a) => {
        const id = columnStageId(a.active);
        return id ? t("cancelled", { stage: nameOf(id) }) : defaultAnnouncements.onDragCancel(a);
      },
    }),
    [nameOf, t],
  );
}

// ---------------------------------------------------------------------------
// The provider: drop target, keyboard moves, order to show
// ---------------------------------------------------------------------------

interface ColumnDragValue {
  canMove: boolean;
  /** The order to draw the columns in (a keyboard move shows as it goes). */
  order: string[];
  /** The column being dragged with the pointer. */
  draggingId: string | null;
  /** The column being held before a touch drag starts. */
  pendingId: string | null;
  /** Where a pointer drag would land (null: nowhere new). */
  target: DropTarget | null;
  /** The column picked up with the keyboard. */
  pickedId: string | null;
  /** Size of the lifted copy and where it was grabbed (pointer drags). */
  ghost: GhostBox | null;
  registerGhost: (el: HTMLElement | null) => void;
  hintId: string;
  register: (stageId: string, el: HTMLElement | null) => void;
  registerHandle: (stageId: string, el: HTMLButtonElement | null) => void;
  onHandleKeyDown: (stageId: string, e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onHandleBlur: (stageId: string) => void;
  nameOf: (stageId: string) => string;
}

/** The lifted copy: its size, and the grab point inside it. */
interface GhostBox {
  id: string;
  width: number;
  height: number;
  /** The pointer's offset from the copy's top-left corner. */
  dx: number;
  dy: number;
}

/** The lifted copy is cut off at this height (px). */
const GHOST_MAX_HEIGHT = 320;
/** The pointer stays at least this far inside the copy's bottom edge (px). */
const GHOST_GRAB_MARGIN = 24;

const ColumnDragContext = createContext<ColumnDragValue | null>(null);

interface ColumnDragProviderProps {
  /** Every stage id, left to right as saved. */
  stageIds: readonly string[];
  canMove: boolean;
  nameOf: (stageId: string) => string;
  /** Called with the new order (every stage id) and the stage that moved. */
  onReorder: (ids: string[], movedId: string) => void;
  children: ReactNode;
}

/** Goes inside the board's DndContext, around its columns. */
export function ColumnDragProvider({ stageIds, canMove, nameOf, onReorder, children }: ColumnDragProviderProps) {
  const t = useTranslations("Boards.stageMove");
  const hintId = useId();
  const columns = useRef(new Map<string, HTMLElement>());
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [kb, setKb] = useState<{ id: string; order: string[] } | null>(null);
  const [ghost, setGhost] = useState<GhostBox | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const ids = useMemo(() => [...stageIds], [stageIds]);

  // What the pointer drag is doing, kept in refs so the window listeners
  // read the latest without re-binding.
  const drag = useRef<{ id: string; x: number; y: number; target: DropTarget | null } | null>(null);
  const idsRef = useRef(ids);
  const kbRef = useRef(kb);
  const ghostRef = useRef<GhostBox | null>(null);
  const ghostEl = useRef<HTMLElement | null>(null);
  useEffect(() => {
    idsRef.current = ids;
    kbRef.current = kb;
  });

  // The copy follows the pointer by its transform alone, written straight
  // to the element (not through React) so it keeps up with every move.
  const placeGhost = useCallback(() => {
    const d = drag.current;
    const g = ghostRef.current;
    const el = ghostEl.current;
    if (!d || !g || !el) return;
    el.style.transform = `translate3d(${Math.round(d.x - g.dx)}px, ${Math.round(d.y - g.dy)}px, 0)`;
  }, []);
  const registerGhost = useCallback(
    (el: HTMLElement | null) => {
      ghostEl.current = el;
      placeGhost();
    },
    [placeGhost],
  );

  const register = useCallback((stageId: string, el: HTMLElement | null) => {
    if (el) columns.current.set(stageId, el);
    else columns.current.delete(stageId);
  }, []);
  const registerHandle = useCallback((stageId: string, el: HTMLButtonElement | null) => {
    if (el) handles.current.set(stageId, el);
    else handles.current.delete(stageId);
  }, []);

  const recompute = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const spans = idsRef.current.flatMap((id) => {
      const el = columns.current.get(id);
      if (!el) return [];
      const r = el.getBoundingClientRect();
      return [{ id, left: r.left, right: r.right }];
    });
    // Let go well above or below the board and the column stays put.
    const area = spans.length ? columns.current.get(spans[0].id)?.closest("[data-board-scroll]") : null;
    const box = area?.getBoundingClientRect();
    const near = !box || isNearBoard(d.y, box.top, box.bottom);
    const next = near ? shownDropTarget(idsRef.current, d.id, dropTargetAt(d.x, spans)) : null;
    if (next?.id !== d.target?.id || next?.side !== d.target?.side) {
      d.target = next;
      setTarget(next);
    }
  }, []);

  // While a column is dragged: follow the pointer, and the board's own
  // scrolling (auto-scroll near the edges moves the columns under it).
  useEffect(() => {
    if (!draggingId) return;
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        recompute();
      });
    };
    const onPointer = (e: PointerEvent | MouseEvent) => {
      if (drag.current) {
        drag.current.x = e.clientX;
        drag.current.y = e.clientY;
        placeGhost();
      }
      schedule();
    };
    const onTouch = (e: TouchEvent) => {
      const touch = e.touches[0] ?? e.changedTouches[0];
      if (touch && drag.current) {
        drag.current.x = touch.clientX;
        drag.current.y = touch.clientY;
        placeGhost();
      }
      schedule();
    };
    window.addEventListener("pointermove", onPointer, { capture: true, passive: true });
    window.addEventListener("mousemove", onPointer, { capture: true, passive: true });
    window.addEventListener("touchmove", onTouch, { capture: true, passive: true });
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    document.body.classList.add("board-column-dragging");
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointer, { capture: true });
      window.removeEventListener("mousemove", onPointer, { capture: true });
      window.removeEventListener("touchmove", onTouch, { capture: true });
      window.removeEventListener("scroll", schedule, { capture: true });
      document.body.classList.remove("board-column-dragging");
    };
  }, [draggingId, recompute, placeGhost]);

  const endPointerDrag = useCallback(() => {
    drag.current = null;
    ghostRef.current = null;
    setDraggingId(null);
    setTarget(null);
    setGhost(null);
  }, []);

  useDndMonitor({
    onDragPending(e) {
      // Only the press-and-hold of a touch drag shows the column lifting.
      const id = String(e.id);
      if (canMove && id.startsWith(COLUMN_PREFIX) && "delay" in e.constraint) setPendingId(id.slice(COLUMN_PREFIX.length));
    },
    onDragAbort() {
      setPendingId(null);
    },
    onDragStart(e) {
      setPendingId(null);
      const id = columnStageId(e.active);
      if (!id || !canMove) return;
      const start = getEventCoordinates(e.activatorEvent);
      const x = start?.x ?? 0;
      const y = start?.y ?? 0;
      drag.current = { id, x, y, target: null };
      // The copy is as wide as the column and as tall (cut off at
      // GHOST_MAX_HEIGHT); the pointer holds it where it grabbed the
      // column, kept inside the copy if it grabbed below the cut.
      const el = columns.current.get(id);
      const r = el?.getBoundingClientRect();
      const width = el?.offsetWidth || r?.width || 0;
      const height = Math.min(el?.offsetHeight || r?.height || 0, GHOST_MAX_HEIGHT);
      const box: GhostBox = {
        id,
        width,
        height,
        dx: r ? Math.min(Math.max(x - r.left, 0), width) : width / 2,
        dy: r ? Math.min(Math.max(y - r.top, 0), Math.max(height - GHOST_GRAB_MARGIN, 0)) : GHOST_GRAB_MARGIN,
      };
      ghostRef.current = box;
      setGhost(box);
      setDraggingId(id);
      if (typeof TouchEvent !== "undefined" && e.activatorEvent instanceof TouchEvent) {
        try {
          navigator.vibrate?.(15);
        } catch {
          // Not every phone lets a page buzz; the drag works the same.
        }
      }
    },
    onDragEnd(e) {
      const id = columnStageId(e.active);
      if (!id || !drag.current) return;
      recompute();
      const where = drag.current.target;
      endPointerDrag();
      if (where) onReorder(moveId(idsRef.current, id, where), id);
    },
    onDragCancel(e) {
      setPendingId(null);
      if (columnStageId(e.active)) endPointerDrag();
    },
  });

  // A keyboard move re-orders the columns on screen, which can take the
  // focus off the handle; put it back.
  useLayoutEffect(() => {
    if (!kb) return;
    const el = handles.current.get(kb.id);
    if (el && document.activeElement !== el) el.focus({ preventScroll: false });
  }, [kb]);

  const say = useCallback((text: string) => {
    // Clearing first makes a repeated line ("now stage 2 of 6") heard again.
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  const placeLine = useCallback(
    (key: "pickedUp" | "movedTo" | "dropped", id: string, order: readonly string[]) =>
      t(key, { stage: nameOf(id), position: order.indexOf(id) + 1, total: order.length }),
    [nameOf, t],
  );

  const onHandleKeyDown = useCallback(
    (stageId: string, e: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (!canMove) return;
      const current = kbRef.current;
      const pick = e.key === " " || e.key === "Enter";
      if (!current || current.id !== stageId) {
        if (!pick) return;
        e.preventDefault();
        const order = [...idsRef.current];
        setKb({ id: stageId, order });
        say(placeLine("pickedUp", stageId, order));
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
        const order = stepId(current.order, stageId, dir);
        if (sameOrder(order, current.order)) return;
        setKb({ id: stageId, order });
        say(placeLine("movedTo", stageId, order));
        return;
      }
      if (pick) {
        e.preventDefault();
        setKb(null);
        say(placeLine("dropped", stageId, current.order));
        if (!sameOrder(current.order, idsRef.current)) onReorder(current.order, stageId);
        return;
      }
      if (e.key === "Escape" || e.key === "Tab") {
        if (e.key === "Escape") e.preventDefault();
        setKb(null);
        say(t("cancelled", { stage: nameOf(stageId) }));
      }
    },
    [canMove, nameOf, onReorder, placeLine, say, t],
  );

  const onHandleBlur = useCallback(
    (stageId: string) => {
      // Re-ordering the columns can blur the handle for a moment (the
      // layout effect above puts the focus back); only a real move away
      // cancels.
      setTimeout(() => {
        const current = kbRef.current;
        if (!current || current.id !== stageId) return;
        if (document.activeElement === handles.current.get(stageId)) return;
        setKb(null);
        say(t("cancelled", { stage: nameOf(stageId) }));
      }, 0);
    },
    [nameOf, say, t],
  );

  const value = useMemo<ColumnDragValue>(
    () => ({
      canMove,
      order: kb?.order ?? ids,
      draggingId,
      pendingId,
      target,
      pickedId: kb?.id ?? null,
      ghost,
      registerGhost,
      hintId,
      register,
      registerHandle,
      onHandleKeyDown,
      onHandleBlur,
      nameOf,
    }),
    [canMove, kb, ids, draggingId, pendingId, target, ghost, registerGhost, hintId, register, registerHandle, onHandleKeyDown, onHandleBlur, nameOf],
  );

  return (
    <ColumnDragContext.Provider value={value}>
      {children}
      {canMove && (
        <>
          <span id={hintId} className="sr-only">
            {t("handleHint")}
          </span>
          <div aria-live="assertive" aria-atomic="true" className="sr-only" data-testid="column-drag-announcer">
            {announcement}
          </div>
        </>
      )}
    </ColumnDragContext.Provider>
  );
}

function useColumnDragContext(): ColumnDragValue {
  const v = useContext(ColumnDragContext);
  if (!v) throw new Error("useBoardColumn needs a ColumnDragProvider");
  return v;
}

/** `items` in the order the columns are drawn (a keyboard move shows as it goes). */
export function useColumnOrder<T>(items: readonly T[], idOf: (item: T) => string): T[] {
  const { order } = useColumnDragContext();
  return useMemo(() => {
    const rank = new Map(order.map((id, i) => [id, i]));
    return [...items].sort((a, b) => (rank.get(idOf(a)) ?? Infinity) - (rank.get(idOf(b)) ?? Infinity));
  }, [items, idOf, order]);
}

/** The column being dragged (for the board's drag overlay), if any. */
export function useDraggedColumnId(): string | null {
  return useColumnDragContext().draggingId;
}

// ---------------------------------------------------------------------------
// One column
// ---------------------------------------------------------------------------

/**
 * Everything a column element needs to be dragged: pass `setColumnNode`
 * as the column's ref, spread `props` on it, add `className`, put
 * `handle` in its header and `indicator` anywhere inside (the column is
 * `relative`).
 */
export function useBoardColumn(stageId: string) {
  const ctx = useColumnDragContext();
  const { canMove, register, draggingId, pendingId, target, pickedId, order } = ctx;
  const { setNodeRef, listeners } = useDraggable({
    id: columnDragId(stageId),
    data: { type: "column", stageId },
    disabled: !canMove,
  });
  const setColumnNode = useCallback(
    (el: HTMLElement | null) => {
      setNodeRef(el);
      register(stageId, el);
    },
    [register, setNodeRef, stageId],
  );
  // The column's own keyboard handle does the keyboard moves; dnd-kit's
  // keyboard start would fire on any Space inside the column.
  const pointerListeners = useMemo(() => {
    if (!canMove || !listeners) return {};
    const { onKeyDown: _ignored, ...rest } = listeners; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest;
  }, [canMove, listeners]);

  const isDragging = draggingId === stageId;
  const side = target?.id === stageId ? target.side : null;
  const index = order.indexOf(stageId);
  const atEdge = (side === "before" && index === 0) || (side === "after" && index === order.length - 1);

  return {
    setColumnNode,
    canMove,
    isDragging,
    props: canMove
      ? { ...pointerListeners, "data-column-draggable": "", "data-column-id": stageId, "data-dragging": isDragging ? "" : undefined }
      : { "data-column-id": stageId },
    className: cn(
      "relative",
      canMove && "cursor-grab select-none [-webkit-touch-callout:none]",
      isDragging && "opacity-35",
      pendingId === stageId && "board-column-lift",
      pickedId === stageId && "ring-2 ring-primary ring-offset-2 ring-offset-background",
    ),
    indicator: side ? <DropIndicator side={side} inset={atEdge} /> : null,
    handle: canMove ? <ColumnHandle stageId={stageId} /> : null,
  };
}

function DropIndicator({ side, inset }: { side: "before" | "after"; inset: boolean }) {
  // In the 12px gap between columns; inside the column at either end of
  // the board, where the gap is cut off by the board's edge.
  const pos = side === "before" ? (inset ? "left-1" : "-left-[7.5px]") : inset ? "right-1" : "-right-[7.5px]";
  return (
    <span
      aria-hidden
      data-testid="column-drop-indicator"
      data-side={side}
      className={cn("pointer-events-none absolute inset-y-1 z-10 w-[3px] rounded-full bg-primary shadow-[0_0_8px_var(--primary)]", pos)}
    />
  );
}

/**
 * Classes for the element that holds a column's `handle` (it must be
 * `relative`): while the keyboard handle shows (focused or picked up)
 * the element makes room for it at its start, so the handle never
 * covers the stage name. Only the name moves, sideways, and only while
 * the keyboard is used; the header keeps its height.
 */
export const COLUMN_HANDLE_ROOM =
  "has-[[data-column-handle]:focus-visible]:pl-6 has-[[data-column-handle][aria-pressed=true]]:pl-6";

/**
 * The grip beside the stage name (a picture of "you can drag this") and
 * the keyboard handle. Both sit out of the header's flow (the element
 * holding them is `relative`, with COLUMN_HANDLE_ROOM): the grip in the
 * column's padding just left of it, so names keep their room, and the
 * handle at its start, unseen until it has the keyboard focus (then the
 * name makes room for it), so it adds no extra button to tap on a phone.
 */
function ColumnHandle({ stageId }: { stageId: string }) {
  const t = useTranslations("Boards.stageMove");
  const { registerHandle, onHandleKeyDown, onHandleBlur, pickedId, hintId, nameOf } = useColumnDragContext();
  const picked = pickedId === stageId;
  return (
    <>
      <GripVertical
        aria-hidden
        data-testid={`column-grip-${stageId}`}
        className="pointer-events-none absolute right-full top-1/2 mr-0.5 size-2.5 -translate-y-1/2 text-muted-foreground/70"
      />
      <button
        type="button"
        ref={(el) => registerHandle(stageId, el)}
        data-column-handle=""
        data-testid={`column-handle-${stageId}`}
        aria-label={t("handle", { stage: nameOf(stageId) })}
        aria-describedby={hintId}
        aria-pressed={picked}
        onKeyDown={(e) => onHandleKeyDown(stageId, e)}
        onBlur={() => onHandleBlur(stageId)}
        className={cn(
          // Out of the way of the mouse (pointer-events-none: the column
          // under it is what you grab), seen only with the keyboard, in
          // the room COLUMN_HANDLE_ROOM makes at the start of the row.
          "pointer-events-none absolute left-0 top-1/2 z-20 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md bg-popover text-foreground opacity-0 shadow-sm outline-none",
          "focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary",
          picked && "bg-primary text-primary-foreground opacity-100",
        )}
      >
        <GripVertical aria-hidden className="size-3.5 shrink-0" />
      </button>
    </>
  );
}

/**
 * The lifted copy of the column being dragged, following the pointer:
 * a solid card (pass the column's surface colour as an opaque
 * background in `className`), tilted a little, with an accent border,
 * cut off at GHOST_MAX_HEIGHT. Render it anywhere inside the
 * ColumnDragProvider (not in DragOverlay): it shows only while a column
 * is dragged with the pointer, and `children` is drawn only then.
 */
export function ColumnGhost({ className, children }: { className?: string; children: (stageId: string) => ReactNode }) {
  const { ghost, registerGhost } = useColumnDragContext();
  if (!ghost || typeof document === "undefined") return null;
  return createPortal(
    <div
      key={ghost.id}
      ref={registerGhost}
      aria-hidden
      data-testid="column-ghost"
      className="pointer-events-none fixed left-0 top-0 z-[1000]"
      style={{ width: ghost.width, height: ghost.height }}
    >
      <div className="board-column-ghost h-full overflow-hidden rounded-xl">
        <div className={cn("h-full", className)}>{children(ghost.id)}</div>
      </div>
    </div>,
    document.body,
  );
}
