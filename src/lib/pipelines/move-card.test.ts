import { describe, expect, it, vi } from 'vitest';
import { saveCardMove } from './move-card';

const ok = (data: unknown) => ({ rpc: vi.fn(async () => ({ data, error: null })) });

describe('saveCardMove', () => {
  it('sends every argument, nulls included', async () => {
    const db = ok({ id: 'd', stage_id: 's', position: 0 });
    await saveCardMove(db, 'd', 's');
    expect(db.rpc).toHaveBeenCalledWith('move_deal', {
      p_deal_id: 'd',
      p_stage_id: 's',
      p_before_id: null,
      p_after_id: null,
      p_lost_reason: null,
    });
  });
  it('passes the neighbours and the lost reason', async () => {
    const db = ok({ id: 'd' });
    await saveCardMove(db, 'd', 's', { beforeId: 'a', afterId: 'b' }, 'price');
    expect(db.rpc).toHaveBeenCalledWith('move_deal', {
      p_deal_id: 'd',
      p_stage_id: 's',
      p_before_id: 'a',
      p_after_id: 'b',
      p_lost_reason: 'price',
    });
  });
  it('returns the saved card', async () => {
    const card = { id: 'd', stage_id: 's', position: 512, status: 'open', lost_reason: null, closed_at: null, updated_at: 'x' };
    await expect(saveCardMove(ok(card), 'd', 's')).resolves.toEqual({ card, error: null });
  });
  it('returns the error', async () => {
    const error = { message: 'no', code: '42501' };
    const db = { rpc: vi.fn(async () => ({ data: null, error })) };
    await expect(saveCardMove(db, 'd', 's')).resolves.toEqual({ card: null, error });
  });
});
