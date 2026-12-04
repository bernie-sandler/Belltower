// Board drag-and-drop state.
//
// While dragging, the board renders card order from a local copy (`items`), so refetches can't
// yank cards around under the pointer. onDragOver moves the card between columns in that copy
// only; onDragEnd sends exactly one move (toColumnId + afterCardId). After the drop the local
// order stays on screen until the optimistic cache update arrives ("settle"), so the card never
// flickers back to its old spot.
//
// A folder header (tickets whose work card is in another column) drags its tickets as one block:
// they move together in the local copy, and the drop sends them all in one request, so a failure
// can't leave the folder split between columns.
//
// Dragging a card of a multi-selection drags the whole selection the same way: at pick-up the
// other selected cards leave their lists (the overlay shows a stack), so the sortable lists only
// ever hold the dragged card. On drop they're put back as one block (in board order) where it
// landed, and the drop sends them in one move-many request.

import type { DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import type { BoardResponse, Column } from '@tt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { groupCards, groupedOrder } from '../../api/board';
import type { MoveCardsVars, MoveVars } from '../../api/cards';
import { setDragging } from '../../lib/dragging';
import { parseDndId, parseGroupDndId } from './dnd';

/** Column id → ordered ids of saved (non-temporary) cards. */
export type Items = Map<number, number[]>;

interface DragState {
  /** The dragged cards in order: one card, a folder's tickets, or the selection. */
  activeIds: number[];
  /** Set when a folder is dragged. */
  group: { parentId: number; firstId: number } | null;
  /** Set when a multi-selection is dragged: the card under the pointer. */
  lead: number | null;
  /** Gathering the selection into one block already changed the order. */
  gathered: boolean;
  items: Items;
  originColumn: number;
  originAfter: number | null;
}

/** Every selected card on the board (in `items`), in board order: columns as given, then top to bottom. */
function selectedInOrder(items: Items, columns: Column[], selection: ReadonlySet<number>): number[] {
  return columns.flatMap((col) => (items.get(col.id) ?? []).filter((id) => selection.has(id)));
}

/**
 * The selection as one block, in board order, as it would be sent; `items` without the cards
 * the dragged one (`lead`) carries. `gathered` is false when the block already sat together,
 * in that order, so dropping it where it was changes nothing.
 */
export function gatherSelection(items: Items, columns: Column[], selection: ReadonlySet<number>, lead: number) {
  const block = selectedInOrder(items, columns, selection);
  const carried = new Set(block.filter((id) => id !== lead));
  const next: Items = new Map();
  for (const [id, list] of items) next.set(id, list.filter((x) => !carried.has(x)));
  const before = items.get(findColumn(items, lead)!) ?? [];
  const at = before.indexOf(block[0]!);
  const gathered = at < 0 || block.some((id, i) => before[at + i] !== id);
  return { block, items: next, gathered };
}

/** `items` with the dragged card (`lead`) standing for its whole block again. */
function expandBlock(items: Items, lead: number, block: number[]): Items {
  const next: Items = new Map();
  for (const [id, list] of items) next.set(id, list.flatMap((x) => (x === lead ? block : [x])));
  return next;
}

function itemsFromBoard(board: BoardResponse, columns: Column[]): Items {
  const groups = groupCards(board);
  const items: Items = new Map();
  for (const col of columns) {
    items.set(
      col.id,
      groupedOrder((groups.get(col.id) ?? []).filter((c) => c.id > 0)).map((c) => c.id),
    );
  }
  return items;
}

export function findColumn(items: Items, cardId: number): number | null {
  for (const [col, ids] of items) if (ids.includes(cardId)) return col;
  return null;
}

export function useBoardDnd(
  board: BoardResponse,
  columns: Column[],
  onMove: (move: MoveVars, onSettled: () => void) => void,
  onMoveGroup: (move: MoveCardsVars, onSettled: () => void, kind: 'folder' | 'selection') => void,
  getSelection: () => ReadonlySet<number> = () => new Set(),
) {
  const derived = useMemo(() => itemsFromBoard(board, columns), [board, columns]);
  const dragRef = useRef<DragState | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [settle, setSettle] = useState<{ items: Items; base: BoardResponse } | null>(null);

  const items: Items = drag?.items ?? (settle && settle.base === board ? settle.items : derived);

  const update = (next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  // Once the cache reflects the move (or anything else changes), drop the settle copy.
  useEffect(() => {
    if (settle && settle.base !== board) setSettle(null);
  }, [board, settle]);

  // Never leave the global flag stuck if the board unmounts mid-drag.
  useEffect(() => () => setDragging(false), []);

  const finish = () => {
    update(null);
    setDragging(false);
  };

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const group = parseGroupDndId(active.id);
    const parsed = group ? null : parseDndId(active.id);
    const first = group?.firstId ?? (parsed?.kind === 'card' ? parsed.id : null);
    if (first === null) return;
    const col = findColumn(items, first);
    if (col === null) return;
    const list = items.get(col) ?? [];
    let activeIds = [first];
    let startItems: Items = new Map(items);
    let lead: number | null = null;
    let gathered = false;
    const selection = getSelection();
    if (group) {
      // The folder's tickets in this column (collapsed ones too: they're still in the list).
      const kids = new Set(board.cards.filter((c) => c.parentId === group.parentId).map((c) => c.id));
      activeIds = list.filter((id) => kids.has(id));
    } else if (selection.has(first) && selection.size > 1) {
      const g = gatherSelection(items, columns, selection, first);
      if (g.block.length > 1) {
        activeIds = g.block;
        startItems = g.items;
        lead = first;
        gathered = g.gathered;
      }
    }
    // Where the block starts now: for an ungathered selection that's its first card, not the lead.
    const index = list.indexOf(activeIds[0]!);
    update({
      activeIds,
      group,
      lead,
      gathered,
      items: startItems,
      originColumn: col,
      originAfter: index > 0 ? (list[index - 1] ?? null) : null,
    });
    setSettle(null);
    setDragging(true, !(activatorEvent instanceof KeyboardEvent));
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const state = dragRef.current;
    if (!state || !over) return;
    const target = parseDndId(over.id);
    if (!target) return;
    const moving = new Set(state.activeIds);
    if (target.kind === 'card' && moving.has(target.id)) return;
    const from = findColumn(state.items, state.lead ?? state.activeIds[0]!);
    const to = target.kind === 'col' ? target.id : findColumn(state.items, target.id);
    if (from === null || to === null || from === to) return;

    const fromList = state.items.get(from) ?? [];
    const toList = state.items.get(to) ?? [];
    let index = toList.length; // over the column itself → bottom
    if (target.kind === 'card') {
      const overIndex = toList.indexOf(target.id);
      const rect = active.rect.current.translated;
      const below = rect !== null && rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2;
      if (overIndex >= 0) index = overIndex + (below ? 1 : 0);
    }
    const next: Items = new Map(state.items);
    next.set(from, fromList.filter((id) => !moving.has(id)));
    // A selection's carried cards stay out of the lists until the drop.
    const shown = state.lead !== null ? [state.lead] : state.activeIds;
    next.set(to, [...toList.slice(0, index), ...shown, ...toList.slice(index)]);
    update({ ...state, items: next });
  };

  const onDragEnd = ({ over }: DragEndEvent) => {
    const state = dragRef.current;
    finish();
    if (!state || !over) return; // dropped outside the board: nothing changes

    let finalItems = state.items;
    // The card under the pointer: for a selection, the one that stands for the block.
    const activeId = state.lead ?? state.activeIds[0]!;
    const col = findColumn(finalItems, activeId);
    if (col === null) return;
    const target = parseDndId(over.id);
    if (!state.group && target?.kind === 'card' && target.id !== activeId) {
      // Within-column reorder: the sortable strategy only moved things visually. (Folders aren't
      // sortable items, so within their own column they stay put.)
      const list = finalItems.get(col) ?? [];
      const fromIndex = list.indexOf(activeId);
      const toIndex = list.indexOf(target.id);
      if (toIndex >= 0 && fromIndex !== toIndex) {
        finalItems = new Map(finalItems);
        finalItems.set(col, arrayMove(list, fromIndex, toIndex));
      }
    }

    if (state.lead !== null) finalItems = expandBlock(finalItems, state.lead, state.activeIds);

    const list = finalItems.get(col) ?? [];
    const index = list.indexOf(state.activeIds[0]!);
    const afterCardId = index > 0 ? (list[index - 1] ?? null) : null;
    // No change: back where it started (for a selection, only if it already sat together there).
    if (!state.gathered && col === state.originColumn && afterCardId === state.originAfter) return;

    setSettle({ items: finalItems, base: board });
    if (state.group || state.lead !== null) {
      onMoveGroup({ cardIds: state.activeIds, toColumnId: col, afterCardId }, () => setSettle(null), state.group ? 'folder' : 'selection');
    } else {
      onMove({ cardId: activeId, toColumnId: col, afterCardId }, () => setSettle(null));
    }
  };

  const onDragCancel = () => finish();

  return {
    items,
    /** The dragged card, the one under the pointer for a selection (null while a folder is dragged). */
    activeId: drag && !drag.group ? (drag.lead ?? drag.activeIds[0]!) : null,
    /** How many cards the dragged card carries (itself included). */
    activeCount: drag?.activeIds.length ?? 0,
    /** The dragged folder: its work card and how many tickets come along. */
    activeGroup: drag?.group ? { parentId: drag.group.parentId, count: drag.activeIds.length } : null,
    isDragging: drag !== null,
    handlers: { onDragStart, onDragOver, onDragEnd, onDragCancel },
  };
}
