/**
 * Templates for the "Add board" dialog, and the checks its stage list
 * must pass before a board is created. Pure: no I/O, no React.
 *
 * Stage names are message keys under `Boards.addDialog.stageNames`, so a
 * new board's stages come out in the coach's language. Colours follow
 * the Opportunity board's palette (migration 068) so boards look alike.
 */

export type BoardTemplateId = "sales" | "renewals" | "blank";

export type BoardStageNameKey =
  | "new"
  | "contacted"
  | "callBooked"
  | "proposalSent"
  | "won"
  | "lost"
  | "dueSoon"
  | "reminded"
  | "renewed"
  | "notRenewing"
  | "toDo"
  | "done";

export interface BoardTemplateStage {
  nameKey: BoardStageNameKey;
  color: string;
}

export interface BoardTemplate {
  id: BoardTemplateId;
  stages: readonly BoardTemplateStage[];
}

const BLUE = "#3b82f6";
const TEAL = "#14b8a6";
const AMBER = "#f59e0b";
const ORANGE = "#f97316";
const GREEN = "#22c55e";
const SLATE = "#64748b";

export const BOARD_TEMPLATES: readonly BoardTemplate[] = [
  {
    id: "sales",
    stages: [
      { nameKey: "new", color: BLUE },
      { nameKey: "contacted", color: TEAL },
      { nameKey: "callBooked", color: AMBER },
      { nameKey: "proposalSent", color: ORANGE },
      { nameKey: "won", color: GREEN },
      { nameKey: "lost", color: SLATE },
    ],
  },
  {
    id: "renewals",
    stages: [
      { nameKey: "dueSoon", color: AMBER },
      { nameKey: "reminded", color: BLUE },
      { nameKey: "renewed", color: GREEN },
      { nameKey: "notRenewing", color: SLATE },
    ],
  },
  {
    id: "blank",
    stages: [
      { nameKey: "toDo", color: BLUE },
      { nameKey: "done", color: GREEN },
    ],
  },
];

/** Colours handed to stages added by hand, in turn. */
export const ADDED_STAGE_COLORS = [
  "#3b82f6",
  "#14b8a6",
  "#f59e0b",
  "#f97316",
  "#8b5cf6",
  "#ec4899",
  "#22c55e",
  "#06b6d4",
  "#64748b",
] as const;

export function boardTemplate(id: BoardTemplateId): BoardTemplate {
  return BOARD_TEMPLATES.find((t) => t.id === id) ?? BOARD_TEMPLATES[0];
}

export type StageListProblem = "empty-name" | "duplicate" | "no-stages";

/**
 * What's wrong with a stage list, or null when it can be saved: at least
 * one stage, every stage named, no two with the same name (case and
 * surrounding spaces ignored).
 */
export function stageListProblem(names: readonly string[]): StageListProblem | null {
  if (names.length === 0) return "no-stages";
  const seen = new Set<string>();
  let duplicate = false;
  for (const raw of names) {
    const name = raw.trim().toLocaleLowerCase();
    if (!name) return "empty-name";
    if (seen.has(name)) duplicate = true;
    seen.add(name);
  }
  return duplicate ? "duplicate" : null;
}

/** Rows for pipeline_stages, in the order shown. */
export function stageRows(
  pipelineId: string,
  stages: readonly { name: string; color: string }[],
): { pipeline_id: string; name: string; color: string; position: number }[] {
  return stages.map((s, position) => ({
    pipeline_id: pipelineId,
    name: s.name.trim(),
    color: s.color,
    position,
  }));
}
