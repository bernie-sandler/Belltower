import { describe, expect, it } from 'vitest';
import { moveBackGroups, undoPatch } from './cards';

describe('undoPatch', () => {
  const before = { title: 'NAS fan', priority: 'medium' as const, labelIds: [1, 2], dueDate: null, version: 4 };

  it('puts back the old values of just the fields that changed', () => {
    expect(undoPatch(before, { priority: 'critical' })).toEqual({ priority: 'medium' });
    expect(undoPatch(before, { labelIds: [1], dueDate: '2026-12-24' })).toEqual({ labelIds: [1, 2], dueDate: null });
  });

  it('has nothing to undo for an edit that changes nothing', () => {
    expect(undoPatch(before, { title: ' NAS fan ' })).toBeNull();
    expect(undoPatch(before, { labelIds: [1, 2] })).toBeNull();
  });

  it("can't undo fields it doesn't know the old value of, or doesn't undo at all", () => {
    expect(undoPatch(before, { description: 'More detail' })).toBeNull(); // not on a board tile
    expect(undoPatch(before, { resolution: null })).toBeNull();
    expect(undoPatch(undefined, { priority: 'critical' })).toBeNull();
  });
});

describe('moveBackGroups', () => {
  it('moves each run of cards that sat together back as one block, in order', () => {
    const origins = new Map([
      [1, { columnId: 10, afterCardId: null }],
      [2, { columnId: 10, afterCardId: 1 }],
      [3, { columnId: 10, afterCardId: 7 }],
      [4, { columnId: 20, afterCardId: 9 }],
    ]);
    expect(moveBackGroups([1, 2, 3, 4], origins)).toEqual([
      { cardIds: [1, 2], toColumnId: 10, afterCardId: null },
      { cardIds: [3], toColumnId: 10, afterCardId: 7 },
      { cardIds: [4], toColumnId: 20, afterCardId: 9 },
    ]);
  });
});
