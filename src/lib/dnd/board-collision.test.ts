import { describe, expect, it } from "vitest";
import { closestCorners, type ClientRect, type CollisionDetection, type DroppableContainer } from "@dnd-kit/core";
import { boardCardCollision, STAGE_LIST } from "./board-collision";

// A board as the browser lays it out at 1440px: columns 260px wide, 12px
// apart, every stage list as tall as the tallest column (flex-1). New
// holds 21 cards 92px tall, 8px apart; Replied is empty; Call booked has
// two cards.
const COL = 260;
const GAP = 12;
const CARD = 92;
const ROW = 100;
const TOP = 200;
const STAGES = ["new", "replied", "call_booked"];
const NEW_CARDS = 21;
const LIST_HEIGHT = NEW_CARDS * ROW - 8;

const rect = (left: number, top: number, width: number, height: number): ClientRect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});
const colLeft = (i: number) => 24 + i * (COL + GAP);

function board(cardsIn: Record<string, number>) {
  const containers: DroppableContainer[] = [];
  const rects = new Map<DroppableContainer["id"], ClientRect>();
  const add = (id: string, data: Record<string, unknown>, r: ClientRect) => {
    containers.push({ id, key: id, data: { current: data }, disabled: false, node: { current: null }, rect: { current: r } } as DroppableContainer);
    rects.set(id, r);
  };
  STAGES.forEach((stage, i) => {
    add(stage, { type: STAGE_LIST }, rect(colLeft(i), TOP, COL, LIST_HEIGHT));
    for (let n = 0; n < (cardsIn[stage] ?? 0); n++) {
      add(`${stage}-${n}`, { type: "card", stageId: stage }, rect(colLeft(i), TOP + n * ROW, COL, CARD));
    }
  });
  return { containers, rects };
}

/** What `detect` says the card is over, with the card held at `held` (pointer at its middle, or the keyboard). */
function overId(detect: CollisionDetection, held: ClientRect, cardsIn: Record<string, number>, keyboard = false) {
  const { containers, rects } = board(cardsIn);
  const collisions = detect({
    active: { id: "new-5", data: { current: { type: "card", stageId: "new" } }, rect: { current: { initial: null, translated: null } } },
    collisionRect: held,
    droppableRects: rects,
    droppableContainers: containers,
    pointerCoordinates: keyboard ? null : { x: held.left + held.width / 2, y: held.top + held.height / 2 },
  });
  return collisions[0]?.id ?? null;
}

const MANY = { new: NEW_CARDS, replied: 0, call_booked: 2 };
const overReplied = (top: number) => rect(colLeft(1), top, COL, CARD);

describe("boardCardCollision", () => {
  it("the old rule (closestCorners on everything) misses an empty stage next to a full one", () => {
    // The bug as the tester saw it: held at the top of the empty Replied
    // list, the card's nearest drop area is still a card in New.
    const id = overId(closestCorners, overReplied(TOP), MANY);
    expect(String(id)).toMatch(/^new-/);
  });

  it("picks the empty stage the card is over: top, middle, bottom, keyboard", () => {
    for (const top of [TOP, TOP + LIST_HEIGHT / 2, TOP + LIST_HEIGHT - CARD]) {
      expect(overId(boardCardCollision, overReplied(top), MANY)).toBe("replied");
      expect(overId(boardCardCollision, overReplied(top), MANY, true)).toBe("replied");
    }
  });

  it("over a stage with cards, the nearest card in that stage", () => {
    // Level with Call booked's second card.
    expect(overId(boardCardCollision, rect(colLeft(2), TOP + ROW, COL, CARD), MANY)).toBe("call_booked-1");
    // Far below Call booked's cards: still its last card (the drop goes under it).
    expect(overId(boardCardCollision, rect(colLeft(2), TOP + 1500, COL, CARD), MANY)).toBe("call_booked-1");
    // Inside New: the card it is level with.
    expect(overId(boardCardCollision, rect(colLeft(0), TOP + 7 * ROW, COL, CARD), MANY)).toBe("new-7");
  });

  it("over a column's header (above its list) or in the gap between columns", () => {
    expect(overId(boardCardCollision, overReplied(TOP - 80), MANY)).toBe("replied");
    // Pointer in the 12px gap, nearer Replied.
    const gapRight = rect(colLeft(1) - 4 - COL / 2, TOP + 300, COL, CARD);
    expect(overId(boardCardCollision, gapRight, MANY)).toBe("replied");
  });

  it("the pointer decides, not the lifted copy's box", () => {
    const { containers, rects } = board(MANY);
    const collisions = boardCardCollision({
      active: { id: "new-5", data: { current: { type: "card", stageId: "new" } }, rect: { current: { initial: null, translated: null } } },
      // The copy is still mostly over New, the pointer already over Replied.
      collisionRect: rect(colLeft(0) + 60, TOP, COL, CARD),
      droppableRects: rects,
      droppableContainers: containers,
      pointerCoordinates: { x: colLeft(1) + 20, y: TOP + 40 },
    });
    expect(collisions[0]?.id).toBe("replied");
  });

  it("with no stage lists (not a board) it is dnd-kit's closestCorners", () => {
    const r = rect(0, 0, 10, 10);
    const containers = [
      { id: "a", key: "a", data: { current: {} }, disabled: false, node: { current: null }, rect: { current: r } },
    ] as unknown as DroppableContainer[];
    const args = {
      active: { id: "x", data: { current: {} }, rect: { current: { initial: null, translated: null } } },
      collisionRect: r,
      droppableRects: new Map([["a", r]]),
      droppableContainers: containers,
      pointerCoordinates: null,
    };
    expect(boardCardCollision(args)).toEqual(closestCorners(args));
  });
});
