/**
 * Saving a board's stage order: one call (reorder_pipeline_stages,
 * migration 074) that sets every stage's position from the list, for
 * the whole team. Only owners and admins may; the database checks.
 */

interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: { message: string; code?: string | null } | null }>;
}

/** Saves `ids` (every stage of the board, left to right). Returns the error, or null. */
export async function saveStageOrder(
  db: RpcClient,
  pipelineId: string,
  ids: readonly string[],
): Promise<{ message: string; code?: string | null } | null> {
  const { error } = await db.rpc('reorder_pipeline_stages', { p_pipeline_id: pipelineId, p_stage_ids: [...ids] });
  return error ?? null;
}
