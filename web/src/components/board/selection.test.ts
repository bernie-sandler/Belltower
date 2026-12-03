import { describe, expect, it } from 'vitest';
import { board, COLUMNS, tile } from '../../test/fixtures';
import { childrenLeftBehind, inBoardOrder } from './selection';
import { gatherSelection, type Items } from './useBoardDnd';

describe('inBoardOrder', () => {
  it('lists the selection column by column, top to bottom', () => {
    const b = board([
      tile({ id: 1, columnId: 2, position: 0 }),
      tile({ id: 2, columnId: 1, position: 1 }),
      tile({ id: 3, columnId: 1, position: 0 }),
      tile({ id: 4, columnId: 2, position: 1 }),
    ]);
    expect(inBoardOrder(b, new Set([1, 2, 3, 4]))).toEqual([3, 2, 1, 4]);
    expect(inBoardOrder(b, new Set([4, 2]))).toEqual([2, 4]);
  });
});

describe('childrenLeftBehind', () => {
  const work = tile({ id: 10, kind: 'work', columnId: 2, position: 0 });
  const kids = [
    tile({ id: 11, parentId: 10, columnId: 1, position: 1 }),
    tile({ id: 12, parentId: 10, columnId: 2, position: 1 }), // already where the work card went
    tile({ id: 13, parentId: 10, columnId: 1, position: 2, completedAt: '2026-11-01T00:00:00Z' }), // finished
    tile({ id: 14, parentId: 10, columnId: 3, position: 0 }), // in Done
    tile({ id: 15, parentId: 10, columnId: 1, position: 0 }),
  ];

  it('offers the open tickets in other columns, in board order', () => {
    const b = board([work, ...kids]);
    expect(childrenLeftBehind(b, [10], 2).map((c) => c.id)).toEqual([15, 11]);
  });

  it('leaves out tickets that are moving anyway, and has nothing for a plain ticket', () => {
    const b = board([work, ...kids]);
    expect(childrenLeftBehind(b, [10, 15], 2).map((c) => c.id)).toEqual([11]);
    expect(childrenLeftBehind(b, [11], 2)).toEqual([]);
  });
});

describe('gatherSelection', () => {
  const items: Items = new Map([
    [1, [1, 2, 3]],
    [2, [4, 5]],
    [3, []],
  ]);

  it('takes the selection, in board order, and leaves only the dragged card in the lists', () => {
    const g = gatherSelection(items, COLUMNS, new Set([1, 3, 5]), 5);
    expect(g.block).toEqual([1, 3, 5]);
    expect(g.items.get(1)).toEqual([2]);
    expect(g.items.get(2)).toEqual([4, 5]);
    expect(g.gathered).toBe(true);
  });

  it('knows when the cards already sat together', () => {
    const g = gatherSelection(items, COLUMNS, new Set([2, 3]), 3);
    expect(g.items.get(1)).toEqual([1, 3]);
    expect(g.gathered).toBe(false);
  });
});
