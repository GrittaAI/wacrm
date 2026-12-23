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

/** /boards with the same query string, for the old /enquiries and /pipelines pages. */
export function boardsRedirectPath(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((v) => query.append(key, v));
    else if (value !== undefined) query.append(key, value);
  }
  const qs = query.toString();
  return qs ? `${BOARDS_PATH}?${qs}` : BOARDS_PATH;
}
