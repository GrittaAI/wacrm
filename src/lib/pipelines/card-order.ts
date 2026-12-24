/**
 * The order of cards inside a stage (deals.position, migration 076) and
 * moving a card by dragging it. Pure, so it is tested on its own
 * (card-order.test.ts); both boards and the save call use it.
 *
 * A card's place is one number, smallest at the top. Places are spread
 * out (CARD_GAP apart) so a move only changes the moved card: it takes
 * the number halfway between the cards above and below it. The database
 * works out the saved number the same way (move_deal) from where those
 * neighbours are when the move arrives, so two people moving cards at
 * once both keep their moves; the number worked out here is only what
 * the screen shows until the save answers.
 */

/** How far apart places are when a stage is (re)numbered. Same as 076. */
export const CARD_GAP = 1024;
/** Closer than this, two places can't be split any more: renumber. Same as 076. */
export const MIN_CARD_GAP = 1e-6;

export interface OrderedCard {
  id: string;
  stage_id: string;
  /** Missing on rows loaded before 076 or by an older query: sorts after placed cards. */
  position?: number | null;
  created_at?: string | null;
}

/**
 * Top to bottom: by place, then newest first, then by id. The database
 * breaks ties the same way (076 renumber_stage_cards); keep them in step.
 */
export function compareCards(a: OrderedCard, b: OrderedCard): number {
  const pa = typeof a.position === 'number' && Number.isFinite(a.position) ? a.position : Infinity;
  const pb = typeof b.position === 'number' && Number.isFinite(b.position) ? b.position : Infinity;
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ca = a.created_at ?? '';
  const cb = b.created_at ?? '';
  if (ca !== cb) return ca > cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** `cards` in board order (a new array). */
export function sortCards<T extends OrderedCard>(cards: readonly T[]): T[] {
  return [...cards].sort(compareCards);
}

/**
 * The place between `above` and `below` (either may be missing: the top
 * or the bottom of the stage, or an empty stage). Returns null when the
 * two are too close (or out of order) to split: the stage needs
 * renumbering first.
 */
export function positionBetween(above: number | null | undefined, below: number | null | undefined): number | null {
  const lo = typeof above === 'number' && Number.isFinite(above) ? above : null;
  const hi = typeof below === 'number' && Number.isFinite(below) ? below : null;
  if (lo === null && hi === null) return 0;
  if (lo === null) return (hi as number) - CARD_GAP;
  if (hi === null) return lo + CARD_GAP;
  const mid = (lo + hi) / 2;
  if (!(hi - lo > MIN_CARD_GAP) || !(mid > lo) || !(mid < hi)) return null;
  return mid;
}

/** Fresh places for a stage's cards, in the order given: CARD_GAP, 2×CARD_GAP, ... */
export function renumber(ids: readonly string[]): Map<string, number> {
  return new Map(ids.map((id, i) => [id, (i + 1) * CARD_GAP]));
}

/** The cards just above and just below `id` in `order` (null at either end, or if missing). */
export function neighboursOf(order: readonly string[], id: string): { beforeId: string | null; afterId: string | null } {
  const i = order.indexOf(id);
  if (i < 0) return { beforeId: null, afterId: null };
  return { beforeId: order[i - 1] ?? null, afterId: order[i + 1] ?? null };
}

/** Each stage's card ids, top to bottom. Stages with no cards get an empty list when listed in `stageIds`. */
export function columnsOf(cards: readonly OrderedCard[], stageIds: readonly string[] = []): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const s of stageIds) out[s] = [];
  for (const c of sortCards(cards)) (out[c.stage_id] ??= []).push(c.id);
  return out;
}

/** The stage `id` is in, in `columns`. */
export function stageOf(columns: Readonly<Record<string, readonly string[]>>, id: string): string | null {
  for (const [stage, ids] of Object.entries(columns)) if (ids.includes(id)) return stage;
  return null;
}

/**
 * `columns` with card `id` taken out of its stage and put in `toStage`
 * at `index` (clamped; the end when missing). A new object; the lists
 * that changed are new arrays.
 */
export function moveInColumns(
  columns: Readonly<Record<string, readonly string[]>>,
  id: string,
  toStage: string,
  index?: number,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [stage, ids] of Object.entries(columns)) out[stage] = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids];
  const target = out[toStage] ?? [];
  const at = index === undefined ? target.length : Math.max(0, Math.min(index, target.length));
  out[toStage] = [...target.slice(0, at), id, ...target.slice(at)];
  return out;
}

/** Where a dropped card goes in its stage: between these two (either may be missing). */
export interface CardPlace {
  beforeId: string | null;
  afterId: string | null;
}

/** What a drop asks the database to do, and what the screen shows meanwhile. */
export interface CardMove {
  dealId: string;
  fromStageId: string;
  toStageId: string;
  /** The card just above the drop spot, as the screen showed it. */
  beforeId: string | null;
  /** The card just below the drop spot, as the screen showed it. */
  afterId: string | null;
}

/**
 * The move a drop makes, from the stage lists before the drag and the
 * lists as the drop left them; null when the card ends where it started.
 */
export function moveFromDrop(
  before: Readonly<Record<string, readonly string[]>>,
  after: Readonly<Record<string, readonly string[]>>,
  dealId: string,
): CardMove | null {
  const from = stageOf(before, dealId);
  const to = stageOf(after, dealId);
  if (!from || !to) return null;
  const was = neighboursOf(before[from], dealId);
  const now = neighboursOf(after[to], dealId);
  if (from === to && was.beforeId === now.beforeId && was.afterId === now.afterId) return null;
  return { dealId, fromStageId: from, toStageId: to, ...now };
}

/**
 * The cards with `move` shown: the moved card in its new stage, with a
 * place between its new neighbours (worked out as the database will),
 * and, in the rare case those two are too close to split, the target
 * stage renumbered. Cards are returned in the order given; only changed
 * ones are new objects.
 */
export function applyCardMove<T extends OrderedCard>(cards: readonly T[], move: CardMove): T[] {
  const moving = cards.find((c) => c.id === move.dealId);
  if (!moving) return [...cards];
  const inTarget = sortCards(cards.filter((c) => c.stage_id === move.toStageId && c.id !== move.dealId));
  const posOf = (id: string | null) => (id ? inTarget.find((c) => c.id === id)?.position ?? undefined : undefined);

  // Mirror move_deal: anchor on the card above when it's still there,
  // else on the card below, else top (or bottom, when only a card above
  // was named).
  const place = (list: readonly T[], pos: (id: string | null) => number | null | undefined) => {
    const ids = list.map((c) => c.id);
    let lo: number | null | undefined;
    let hi: number | null | undefined;
    const aboveAt = move.beforeId ? ids.indexOf(move.beforeId) : -1;
    const belowAt = move.afterId ? ids.indexOf(move.afterId) : -1;
    if (aboveAt >= 0) {
      lo = pos(move.beforeId);
      hi = list[aboveAt + 1]?.position;
    } else if (belowAt >= 0) {
      hi = pos(move.afterId);
      lo = belowAt > 0 ? list[belowAt - 1]?.position : null;
    } else if (move.beforeId && !move.afterId) {
      lo = list[list.length - 1]?.position;
    } else {
      hi = list[0]?.position;
    }
    return positionBetween(lo ?? null, hi ?? null);
  };

  let position = place(inTarget, posOf);
  let renumbered: Map<string, number> | null = null;
  if (position === null) {
    renumbered = renumber(inTarget.map((c) => c.id));
    const fresh = inTarget.map((c) => ({ ...c, position: renumbered!.get(c.id) }));
    position = place(fresh, (id) => (id ? renumbered!.get(id) : undefined)) ?? 0;
  }

  return cards.map((c) => {
    if (c.id === move.dealId) return { ...c, stage_id: move.toStageId, position };
    if (renumbered?.has(c.id)) return { ...c, position: renumbered.get(c.id) };
    return c;
  });
}

/** An arrow key, for a card picked up with the keyboard. */
export type CardKeyDirection = 'up' | 'down' | 'left' | 'right';

/** Where an arrow key takes a card picked up with the keyboard (see keyboardStep). */
export type CardKeyStep =
  /** Inside its stage: into the place of this card (the card itself: back to where it started). */
  | { kind: 'place'; overId: string; dir: 'up' | 'down' }
  /** Into the stage next to it, at this index (0 = top; the list's length = bottom). */
  | { kind: 'stage'; stageId: string; index: number; beforeCardId: string | null; lastCardId: string | null }
  | null;

/**
 * Where an arrow key takes a card that was picked up with the keyboard,
 * from the stage lists as the drag shows them (`columns`, the card in
 * the stage it is in now) and the card it is over:
 *
 *   - up / down: one place up or down inside its own stage, never out of
 *     it (null at the top or the bottom: the card stays);
 *   - left / right: into the stage next to it (in `stageOrder`, as the
 *     board shows them), at the place nearest the card's height on the
 *     screen: below every card whose middle is above the card's middle
 *     (`middleOf`, `activeMiddle`); null at either end of the board.
 *
 * It never targets a stage's drop area for up and down, so the keyboard
 * can't move a card to another stage by accident.
 */
export function keyboardStep(
  columns: Readonly<Record<string, readonly string[]>>,
  stageOrder: readonly string[],
  activeId: string,
  overId: string | null,
  dir: CardKeyDirection,
  middleOf: (cardId: string) => number | null,
  activeMiddle: number,
): CardKeyStep {
  const stage = stageOf(columns, activeId);
  if (!stage) return null;
  const list = columns[stage];
  // Inside a stage the sortable puts the card in the place of the card it is over.
  const at = overId && overId !== activeId && list.includes(overId) ? list.indexOf(overId) : list.indexOf(activeId);

  if (dir === 'up' || dir === 'down') {
    const to = at + (dir === 'up' ? -1 : 1);
    if (to < 0 || to >= list.length) return null;
    return { kind: 'place', overId: list[to], dir };
  }

  const next = stageOrder[stageOrder.indexOf(stage) + (dir === 'left' ? -1 : 1)];
  if (!next || stageOrder.indexOf(stage) < 0 || !(next in columns)) return null;
  const target = columns[next].filter((id) => id !== activeId);
  let index = 0;
  for (const id of target) {
    const m = middleOf(id);
    // Half a pixel of slack: a card level with this one goes below it.
    if (m !== null && m < activeMiddle - 0.5) index += 1;
    else break;
  }
  return {
    kind: 'stage',
    stageId: next,
    index,
    beforeCardId: target[index] ?? null,
    lastCardId: target[target.length - 1] ?? null,
  };
}
