/**
 * Saving a card's move: one call (move_deal, migration 076) that puts
 * the card in a stage between two others, for the whole team. Agents
 * and up may; the database checks, and works out the card's place from
 * where those two are when the call arrives, so a teammate's move made
 * meanwhile is kept. On the Opportunity board it also sets the card's
 * status from the stage (Won, Lost, open) and the reason it was lost.
 */
import type { CardPlace } from './card-order';

interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string | null } | null }>;
}

/** The moved card as saved. */
export interface MovedCard {
  id: string;
  stage_id: string;
  position: number;
  status: string | null;
  lost_reason: string | null;
  closed_at: string | null;
  updated_at: string | null;
}

/**
 * Moves `dealId` into `stageId` between `place.beforeId` (above) and
 * `place.afterId` (below); no place puts it at the top. Returns the card
 * as saved, or the error.
 */
export async function saveCardMove(
  db: RpcClient,
  dealId: string,
  stageId: string,
  place: CardPlace | null = null,
  lostReason: string | null = null,
): Promise<{ card: MovedCard | null; error: { message: string; code?: string | null } | null }> {
  // Every argument, nulls too: the data engine finds the function by the names given.
  const { data, error } = await db.rpc('move_deal', {
    p_deal_id: dealId,
    p_stage_id: stageId,
    p_before_id: place?.beforeId ?? null,
    p_after_id: place?.afterId ?? null,
    p_lost_reason: lostReason,
  });
  if (error) return { card: null, error };
  const card = data && typeof data === 'object' ? (data as MovedCard) : null;
  return { card, error: null };
}
