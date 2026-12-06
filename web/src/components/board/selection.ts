// Multi-select helpers: the selected cards in board order, and the tickets a moved work card
// leaves behind in other columns (offered to move along with it).

import type { BoardResponse, CardTile } from '@tt/shared';
import { groupCards, groupedOrder } from '../../api/board';

/** The ids in `selection`, in the order the board shows them (columns left to right, top to bottom). */
export function inBoardOrder(board: BoardResponse, selection: ReadonlySet<number>): number[] {
  const groups = groupCards(board);
  const columns = [...board.columns].sort((a, b) => a.position - b.position);
  return columns.flatMap((col) => groupedOrder(groups.get(col.id) ?? []).flatMap((c) => (selection.has(c.id) ? [c.id] : [])));
}

/**
 * Open tickets of the moved work cards that sit in a column other than `toColumnId`, in board
 * order: the ones worth offering to move along. Tickets already moving, and finished ones (done,
 * or in a Done column), stay where they are.
 */
export function childrenLeftBehind(board: BoardResponse, movedIds: readonly number[], toColumnId: number): CardTile[] {
  const moved = new Set(movedIds);
  const parents = new Set(board.cards.filter((c) => moved.has(c.id) && c.kind === 'work').map((c) => c.id));
  if (parents.size === 0) return [];
  const doneColumns = new Set(board.columns.filter((c) => c.role === 'done').map((c) => c.id));
  const left = new Set(
    board.cards
      .filter(
        (c) =>
          c.id > 0 &&
          c.parentId !== null &&
          parents.has(c.parentId) &&
          !moved.has(c.id) &&
          c.columnId !== toColumnId &&
          !c.completedAt &&
          !doneColumns.has(c.columnId),
      )
      .map((c) => c.id),
  );
  const order = inBoardOrder(board, left);
  const byId = new Map(board.cards.map((c) => [c.id, c] as const));
  return order.map((id) => byId.get(id)!);
}
