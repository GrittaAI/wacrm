"use client";

import { useCallback, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  useSensor,
  useSensors,
  useDroppable,
  type DragCancelEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { BoardKeyboardSensor } from "@/lib/dnd/board-keyboard-sensor";
import { boardCardCollision, STAGE_LIST } from "@/lib/dnd/board-collision";
import type { Deal, PipelineStage } from "@/types";
import { DealCard } from "./deal-card";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { BOARD_COLUMN_WIDTH } from "@/components/boards/board-layout";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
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
import type { ColumnMove } from "@/components/coaching/enquiry-board";
import {
  CardList,
  CardOverlay,
  SortableCard,
  boardAnnouncements,
  cardCursor,
  useCardDrag,
} from "@/components/boards/card-drag";
import { columnsOf, type CardMove } from "@/lib/pipelines/card-order";

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  /** A card was dropped somewhere new: inside its stage or in another one. */
  onDealMoved: (move: CardMove) => void;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
  /** Moving the stage columns (owners and admins). */
  columnMove?: ColumnMove;
}

const NO_COLUMN_MOVE: ColumnMove = { canMove: false, onReorder: () => {} };
const CARD_DROP = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };
const stageId = (s: PipelineStage) => s.id;

export function PipelineBoard({
  stages,
  deals,
  onDealMoved,
  onAddDeal,
  onEditDeal,
  columnMove = NO_COLUMN_MOVE,
}: PipelineBoardProps) {
  const { defaultCurrency } = useAuth();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  // Cards and columns land differently: a dropped column has no drop animation.
  const [lastKind, setLastKind] = useState<"card" | "column">("card");
  const reducedMotion = useReducedMotion();

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages],
  );

  // Viewers can open a card but not move it.
  const canDrag = useCan("send-messages");
  const stageIds = useMemo(() => sortedStages.map((s) => s.id), [sortedStages]);
  const dealById = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals]);
  // Each stage's cards in the team's order (deals.position).
  const savedColumns = useMemo(() => columnsOf(deals, stageIds), [deals, stageIds]);
  const nameOf = useCallback(
    (id: string) => sortedStages.find((s) => s.id === id)?.name ?? "",
    [sortedStages],
  );
  const cardName = useCallback((id: string) => dealById.get(id)?.title ?? "", [dealById]);
  const cards = useCardDrag({ columns: savedColumns, onMove: onDealMoved, cardName, stageName: nameOf, stageOrder: stageIds });

  // As saved, or as a card drag has moved them so far.
  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const stage of sortedStages) {
      map.set(
        stage.id,
        (cards.columns[stage.id] ?? []).flatMap((id) => {
          const deal = dealById.get(id);
          return deal ? [deal] : [];
        }),
      );
    }
    return map;
  }, [sortedStages, cards.columns, dealById]);

  // One start rule for cards and columns, the same as the Opportunity
  // board: a 5px mouse move (so a click still opens a card), or press
  // and hold 250ms on a phone (so a swipe still scrolls the board).
  // Keyboard, cards only: focus a card, Space picks it up, the arrow
  // keys move it (up and down in its stage, left and right to the next
  // stage), Space drops it, Escape cancels; Enter still opens it.
  // (Columns have their own keyboard handle.)
  const sensors = useSensors(
    useSensor(BoardMouseSensor, { activationConstraint: COLUMN_MOUSE_START }),
    useSensor(BoardTouchSensor, { activationConstraint: COLUMN_TOUCH_START }),
    useSensor(BoardKeyboardSensor, cards.keyboard),
  );
  const columnAnnouncements = useColumnAnnouncements(nameOf);
  const announcements = useMemo(
    () => boardAnnouncements(columnAnnouncements, cards.announcements),
    [columnAnnouncements, cards.announcements],
  );
  const collision = useMemo(() => boardCollision(boardCardCollision), []);

  const activeDeal = activeDealId
    ? deals.find((d) => d.id === activeDealId) ?? null
    : null;

  function handleDragStart(event: DragStartEvent) {
    const column = isColumnDrag(event.active);
    setLastKind(column ? "column" : "card");
    setActiveDealId(column ? null : String(event.active.id));
    cards.onDragStart(event);
  }

  function handleDragOver(event: DragOverEvent) {
    cards.onDragOver(event);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDealId(null);
    cards.onDragEnd(event);
  }

  function handleDragCancel(event: DragCancelEvent) {
    setActiveDealId(null);
    cards.onDragCancel(event);
  }

  // A drop can end in a click on the card; that shouldn't open it.
  const { justDropped } = cards;
  const openDeal = useCallback(
    (deal: Deal) => {
      if (!justDropped()) onEditDeal(deal);
    },
    [justDropped, onEditDeal],
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{ announcements, screenReaderInstructions: cards.screenReaderInstructions }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <ColumnDragProvider stageIds={stageIds} canMove={columnMove.canMove} nameOf={nameOf} onReorder={columnMove.onReorder}>
      <StageColumns
        stages={sortedStages}
        dealsByStage={dealsByStage}
        currency={defaultCurrency}
        canDrag={canDrag}
        onAddDeal={onAddDeal}
        onEditDeal={openDeal}
      />

      <DragOverlay dropAnimation={lastKind === "column" || reducedMotion ? null : CARD_DROP} modifiers={cards.overlayModifiers}>
        {activeDeal ? (
          <CardOverlay heldBy={cards.heldBy}>
            <DealCard
              deal={activeDeal}
              stage={sortedStages.find((s) => s.id === activeDeal.stage_id) ?? null}
              onEdit={() => {}}
              isOverlay
              cursorClass={cardCursor(true)}
            />
          </CardOverlay>
        ) : null}
      </DragOverlay>
      <ColumnOverlay stages={sortedStages} dealsByStage={dealsByStage} currency={defaultCurrency} />
      </ColumnDragProvider>

    </DndContext>
  );
}

function StageColumns({
  stages,
  dealsByStage,
  currency,
  canDrag,
  onAddDeal,
  onEditDeal,
}: {
  stages: PipelineStage[];
  dealsByStage: Map<string, Deal[]>;
  currency: string;
  canDrag: boolean;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  // In the saved order, or as a keyboard move shows it while it happens.
  const ordered = useColumnOrder(stages, stageId);
  return (
    // snap-x + snap-mandatory on mobile so swipes land the next
    // stage cleanly at the viewport edge instead of mid-column.
    // Disabled on lg+ where snapping would interfere with the
    // natural layout. The board can still overflow horizontally on
    // lg+ once a pipeline has many stages (columns keep a 260px
    // min-width), so a thin scrollbar stays visible on desktop.
    <>
    <div data-board-scroll className="pipeline-scroll flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none max-md:scrollbar-none">
      {ordered.map((stage) => {
        const stageDeals = dealsByStage.get(stage.id) ?? [];
        const totalValue = stageDeals.reduce((s, d) => s + Number(d.value || 0), 0);
        return (
          <StageColumn
            key={stage.id}
            stage={stage}
            deals={stageDeals}
            totalValue={totalValue}
            currency={currency}
            canDrag={canDrag}
            onAddDeal={onAddDeal}
            onEditDeal={onEditDeal}
          />
        );
      })}
    </div>
    <style jsx>{`
      .pipeline-scroll {
        scroll-behavior: smooth;
      }
      /* On touch devices the peek/snap layout already signals there's
         more to swipe, so the scrollbar is hidden for a clean look.
         On desktop (mouse) the board can overflow with many stages
         and there is no peek hint, so keep a thin, themed scrollbar
         visible to make the overflow discoverable and usable. */
      @media (hover: none), (pointer: coarse) {
        .pipeline-scroll::-webkit-scrollbar {
          height: 0;
          display: none;
        }
        .pipeline-scroll {
          scrollbar-width: none;
        }
      }
      @media (hover: hover) and (pointer: fine) {
        .pipeline-scroll {
          scrollbar-width: thin;
          scrollbar-color: var(--border) transparent;
        }
        .pipeline-scroll::-webkit-scrollbar {
          height: 8px;
        }
        .pipeline-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .pipeline-scroll::-webkit-scrollbar-thumb {
          background-color: var(--border);
          border-radius: 9999px;
        }
        .pipeline-scroll::-webkit-scrollbar-thumb:hover {
          background-color: var(--muted-foreground);
        }
      }
    `}</style>
    </>
  );
}

/**
 * The lifted copy of a column that follows the pointer. Solid: the
 * column's own surface (card at 60% over the page) mixed opaque, so
 * nothing under it shows through, in the dark and the light theme.
 */
function ColumnOverlay({
  stages,
  dealsByStage,
  currency,
}: {
  stages: PipelineStage[];
  dealsByStage: Map<string, Deal[]>;
  currency: string;
}) {
  return (
    <ColumnGhost className="flex flex-col bg-[color-mix(in_oklab,var(--card)_60%,var(--background))] p-3">
      {(stageId) => {
        const stage = stages.find((s) => s.id === stageId);
        if (!stage) return null;
        const stageDeals = dealsByStage.get(stage.id) ?? [];
        const totalValue = stageDeals.reduce((s, d) => s + Number(d.value || 0), 0);
        return (
          <>
            <StageHeader stage={stage} count={stageDeals.length} totalValue={totalValue} currency={currency} />
            <div className="mt-3 flex flex-col gap-2">
              {stageDeals.slice(0, 4).map((deal) => (
                <DealCard key={deal.id} deal={deal} stage={stage} onEdit={() => {}} isOverlay />
              ))}
            </div>
          </>
        );
      }}
    </ColumnGhost>
  );
}

function StageHeader({
  stage,
  count,
  totalValue,
  currency,
  handle,
}: {
  stage: PipelineStage;
  count: number;
  totalValue: number;
  currency: string;
  handle?: React.ReactNode;
}) {
  return (
    // select-none: dragging across a header never selects its text.
    <div className="select-none">
      {/* 3px colored top border — sits above the column's padding */}
      <div
        className="-mx-3 -mt-3 h-[3px] rounded-t-xl"
        style={{ backgroundColor: stage.color }}
      />
      <div className="flex items-start justify-between gap-2 pt-3">
        {/* A long name wraps rather than being cut off. The drag grip
            and keyboard handle (owners and admins) sit beside it. */}
        <div className={cn("relative min-w-0", COLUMN_HANDLE_ROOM)}>
          {handle}
          <h3 className="break-words text-sm font-semibold leading-tight text-foreground lg:text-[13px]">
            {stage.name}
          </h3>
        </div>
        <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatCurrency(totalValue, currency)}
      </p>
    </div>
  );
}

function StageColumn({
  stage,
  deals,
  totalValue,
  currency,
  canDrag,
  onAddDeal,
  onEditDeal,
}: {
  stage: PipelineStage;
  deals: Deal[];
  totalValue: number;
  currency: string;
  canDrag: boolean;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}) {
  const t = useTranslations("Pipelines.board");
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, data: { type: STAGE_LIST } });
  const { setColumnNode, props: dragProps, className: dragClass, indicator, handle } = useBoardColumn(stage.id);

  return (
    // On mobile each column is `w-[85vw]` (with a reasonable min/max)
    // so the next column's edge peeks in — a "there's more here" hint.
    // snap-start lands each column cleanly when swiping. On lg+ we
    // restore the flex-1 share-the-row behavior. The droppable ref is
    // on the inner messages region below — intentionally NOT here, so
    // a drag over the column header doesn't highlight the whole column.
    // Sized like the Opportunity board's columns (BOARD_COLUMN_WIDTH), so
    // six stages fit side by side on a 1440px laptop with the menu open;
    // more than that scroll sideways. Owners and admins drag the column
    // itself from anywhere but its cards and buttons (useBoardColumn).
    <div
      ref={setColumnNode}
      {...dragProps}
      className={cn(BOARD_COLUMN_WIDTH, "flex snap-start flex-col rounded-xl border border-border bg-card/60 p-3 lg:snap-none", dragClass)}
    >
      {indicator}
      <StageHeader stage={stage} count={deals.length} totalValue={totalValue} currency={currency} handle={handle} />

      <div
        ref={setNodeRef}
        data-card-stage-list={stage.id}
        className={`mt-3 flex flex-1 flex-col gap-2 rounded-lg transition-all ${
          isOver
            ? "bg-primary/5 outline outline-2 outline-dashed outline-primary outline-offset-2"
            : ""
        }`}
      >
        <CardList ids={deals.map((d) => d.id)}>
          {deals.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border-2 border-dashed border-border py-10 text-xs text-muted-foreground">
              {canDrag ? t("dropDealHere") : t("emptyColumn")}
            </div>
          ) : (
            deals.map((deal) => (
              <SortableCard key={deal.id} id={deal.id} stageId={stage.id} canDrag={canDrag}>
                <DealCard deal={deal} stage={stage} onEdit={onEditDeal} cursorClass={cardCursor(canDrag)} />
              </SortableCard>
            ))
          )}
        </CardList>
      </div>

      {/* Only for people who can add and move cards (a view-only role
          doesn't see the action at all; owner's rule). */}
      {canDrag && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onAddDeal(stage.id)}
          className="mt-3 w-full justify-start border border-dashed border-border bg-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
        >
          <Plus className="mr-1 h-3 w-3" />
          {t("addDeal")}
        </Button>
      )}
    </div>
  );
}
