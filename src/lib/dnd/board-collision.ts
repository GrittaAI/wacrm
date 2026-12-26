import { closestCorners, type ClientRect, type CollisionDetection, type DroppableContainer } from "@dnd-kit/core";

/**
 * How a dragged card on a board finds what it is over (the Opportunity
 * board and every other board).
 *
 * Two steps, so a stage is picked by where the card is, not by which
 * drop area's corners happen to be nearest:
 *   1. the stage: the stage list under the pointer, left to right (its
 *      x span; with the keyboard, which has no pointer, the dragged
 *      card's centre). Between two columns, the nearer one;
 *   2. the place inside it: the stage's card nearest by corners (as
 *      before), or, for a stage with no cards, the stage list itself.
 *
 * Why not dnd-kit's closestCorners on everything (the old rule): every
 * stage list stretches to the tallest column, so on a board where one
 * stage holds many cards an empty stage's list is very tall, its bottom
 * corners far below the card, and the card's own slot in the stage next
 * to it measured nearer. A card held over an empty stage kept its place
 * in the old one and snapped back on the drop.
 *
 * Stage lists are the droppables with data { type: STAGE_LIST }; cards
 * are the sortable ones with data { type: "card", stageId }.
 */
export const STAGE_LIST = "stage-list";

type Point = { x: number; y: number };

/** The stage list under `point` left to right, else the nearest one sideways. */
function stageAt(point: Point, stages: DroppableContainer[], rects: Map<DroppableContainer["id"], ClientRect>) {
  let best: DroppableContainer | null = null;
  let bestGap = Infinity;
  for (const stage of stages) {
    const r = rects.get(stage.id);
    if (!r) continue;
    const gap = point.x < r.left ? r.left - point.x : point.x > r.right ? point.x - r.right : 0;
    if (gap < bestGap) {
      best = stage;
      bestGap = gap;
    }
  }
  return best;
}

export const boardCardCollision: CollisionDetection = (args) => {
  const { droppableContainers, droppableRects, pointerCoordinates, collisionRect } = args;
  const stages = droppableContainers.filter((c) => c.data.current?.type === STAGE_LIST);
  // Not a board (no stage lists): dnd-kit's own rule.
  if (!stages.length) return closestCorners(args);
  const point = pointerCoordinates ?? {
    x: collisionRect.left + collisionRect.width / 2,
    y: collisionRect.top + collisionRect.height / 2,
  };
  const stage = stageAt(point, stages, droppableRects);
  if (!stage) return [];
  const cards = droppableContainers.filter(
    (c) => c.data.current?.type === "card" && c.data.current?.stageId === stage.id && droppableRects.has(c.id),
  );
  if (!cards.length) return [{ id: stage.id, data: { droppableContainer: stage, value: 0 } }];
  return closestCorners({ ...args, droppableContainers: cards });
};
