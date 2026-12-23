/**
 * The Boards screen (/boards): which board a URL shows, and the link to
 * each board. Pure, so the rules are unit-tested.
 *
 *   /boards                 the Opportunity board (pipelines.is_enquiries)
 *   /boards?board=<id>      any other board; the Opportunity board's own
 *                           id also opens it
 */

export const BOARDS_PATH = "/boards";

export interface BoardSummary {
  id: string;
  name: string;
  created_at: string;
  is_enquiries?: boolean | null;
}

/** Link to a board. No id (or the Opportunity board's id) → plain /boards. */
export function boardHref(pipelineId?: string | null, opportunityId?: string | null): string {
  if (!pipelineId || pipelineId === opportunityId) return BOARDS_PATH;
  return `${BOARDS_PATH}?board=${encodeURIComponent(pipelineId)}`;
}

/** The Opportunity board first, then every other board oldest first. */
export function orderBoards<T extends BoardSummary>(boards: readonly T[]): { opportunity: T | null; others: T[] } {
  const opportunity = boards.find((b) => b.is_enquiries) ?? null;
  const others = boards
    .filter((b) => !b.is_enquiries)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { opportunity, others };
}

/** Names the Opportunity board is given by the app (068 made 'Enquiries', 073 'Opportunity'). */
const DEFAULT_OPPORTUNITY_NAMES = new Set(["Opportunity", "Enquiries"]);

/**
 * The Opportunity tab's label. Every account stores the English default,
 * so while the board still carries it, show the title in the coach's
 * language; a name the coach chose shows as they wrote it.
 */
export function opportunityBoardName(stored: string | null | undefined, translatedTitle: string): string {
  const name = stored?.trim();
  if (!name || DEFAULT_OPPORTUNITY_NAMES.has(name)) return translatedTitle;
  return stored as string;
}

/**
 * Tab counts from board_open_counts' rows: every board in the list gets
 * a number, 0 when it has no row (no open cards). Rows for boards not in
 * the list are ignored.
 */
export function openCountsByBoard(
  boards: readonly { id: string }[],
  rows: readonly { pipeline_id: string; open_count: number | string }[],
): Map<string, number> {
  const byId = new Map(rows.map((r) => [r.pipeline_id, Number(r.open_count) || 0]));
  return new Map(boards.map((b) => [b.id, byId.get(b.id) ?? 0]));
}

export type BoardSelection<T> =
  | { kind: "opportunity" }
  | { kind: "board"; board: T }
  /** The URL names a board this account doesn't have (deleted, or not theirs). */
  | { kind: "missing" };

/** Which board `?board=` points at, given the account's boards. */
export function selectBoard<T extends BoardSummary>(
  param: string | null | undefined,
  boards: readonly T[],
): BoardSelection<T> {
  if (!param) return { kind: "opportunity" };
  const board = boards.find((b) => b.id === param);
  if (!board) return { kind: "missing" };
  if (board.is_enquiries) return { kind: "opportunity" };
  return { kind: "board", board };
}
