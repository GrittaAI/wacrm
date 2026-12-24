import { describe, expect, it } from 'vitest';
import { columnDragId, columnStageId, isColumnDrag } from './column-drag';

// A card's drag data names its stage too ({ type: "card", stageId }):
// it must never read as a column drag, or a card drag would also lift
// the column and could move it on the drop.
const data = (current: Record<string, unknown> | undefined) => ({ data: { current } });

describe('columnStageId / isColumnDrag', () => {
  it('a column drag gives its stage', () => {
    const column = data({ type: 'column', stageId: 's1' });
    expect(isColumnDrag(column)).toBe(true);
    expect(columnStageId(column)).toBe('s1');
    expect(columnDragId('s1')).toBe('column:s1');
  });

  it('a card drag is not a column drag, though its data names a stage', () => {
    const card = data({ type: 'card', stageId: 's1' });
    expect(isColumnDrag(card)).toBe(false);
    expect(columnStageId(card)).toBeNull();
  });

  it('nothing, or data without a kind, is no column', () => {
    expect(columnStageId(null)).toBeNull();
    expect(columnStageId(data(undefined))).toBeNull();
    expect(columnStageId(data({ stageId: 's1' }))).toBeNull();
  });
});
