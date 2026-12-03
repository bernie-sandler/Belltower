// "Move to…": the one place (besides drag and drop) to move a card. A bottom sheet on phones and
// a small dialog on desktop. Pick a column, then Top or Bottom; or one-tap "Mark done".

import { ArrowDownToLine, ArrowLeft, ArrowUpToLine, ChevronRight, CircleCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { blockedCompletionMessage, bottomAnchor, completionBlocked, currentAnchor, groupCards, sortedColumns, useBoard } from '../../api/board';
import { useMoveCard, useMoveCards } from '../../api/cards';
import { useOfferChildren } from '../board/useOfferChildren';
import { useShell } from '../shell/ShellContext';
import { cls } from '../../lib/cls';
import { toast } from '../../lib/toast';
import { Modal } from '../common/Modal';
import { Spinner } from '../common/Status';
import { CompleteWorkDialog } from './CompleteWorkDialog';
import { ResolveDialog } from './ResolveDialog';

interface Props {
  /** The card to move, or the first of `cardIds`. */
  cardId: number;
  /** Several cards (a board selection), in board order: moved together as one block. */
  cardIds?: number[];
  onClose: () => void;
  /** After a move was sent. */
  onMoved?: () => void;
}

export function MoveToSheet({ cardId, cardIds, onClose, onMoved }: Props) {
  const { data: board } = useBoard();
  const moveCard = useMoveCard();
  const moveCards = useMoveCards();
  const offerChildren = useOfferChildren();
  const shell = useShell();
  const many = cardIds && cardIds.length > 1 ? cardIds : null;
  const [selected, setSelected] = useState<number | null>(null);
  const [askingDone, setAskingDone] = useState(false);
  const topRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastSelected = useRef<number | null>(null);

  // Keep keyboard focus sensible when switching between the two steps.
  useEffect(() => {
    if (selected !== null) {
      lastSelected.current = selected;
      topRef.current?.focus({ preventScroll: true });
    } else if (lastSelected.current !== null) {
      listRef.current?.querySelector<HTMLElement>(`[data-column-id="${lastSelected.current}"]`)?.focus({ preventScroll: true });
    }
  }, [selected]);

  if (!board) {
    return (
      <Modal title="Move card" variant="sheet" size="sm" onClose={onClose}>
        <div className="modal-body">
          <Spinner />
        </div>
      </Modal>
    );
  }

  const tile = board.cards.find((c) => c.id === cardId);
  const columns = sortedColumns(board.columns);
  const groups = groupCards(board);
  const doneColumn = columns.find((c) => c.role === 'done');
  const selectedColumn = columns.find((c) => c.id === selected);

  function moveMany(ids: number[], toColumnId: number, where: 'top' | 'bottom') {
    if (!board) return;
    const moving = new Set(ids);
    const rest = (groups.get(toColumnId) ?? []).filter((c) => c.id > 0 && !moving.has(c.id));
    const afterCardId = where === 'top' ? null : (rest[rest.length - 1]?.id ?? null);
    const blocked = ids.map((id) => completionBlocked(board, id, toColumnId)).find((m) => m !== null);
    onClose();
    if (blocked) {
      toast(blocked, { kind: 'warning' });
      return;
    }
    const target = columns.find((c) => c.id === toColumnId);
    const changedColumn = ids.filter((id) => board.cards.find((c) => c.id === id)?.columnId !== toColumnId);
    // mutateAsync, not mutate's callbacks: this sheet has closed by the time the move finishes.
    // A failure is toasted by useMoveCards itself.
    moveCards.mutateAsync({ cardIds: ids, toColumnId, afterCardId }).then(
      () => {
        toast(`Moved ${ids.length} cards to ${target?.name ?? 'column'}`, { kind: 'success', durationMs: 2500 });
        offerChildren(changedColumn, toColumnId);
      },
      () => {},
    );
    onMoved?.();
  }

  function move(toColumnId: number, where: 'top' | 'bottom') {
    if (many) {
      moveMany(many, toColumnId, where);
      return;
    }
    if (!board || !tile) return;
    const afterCardId = where === 'top' ? null : bottomAnchor(board, toColumnId, cardId);
    const unchanged = toColumnId === tile.columnId && afterCardId === currentAnchor(board, cardId);
    const blocked = completionBlocked(board, cardId, toColumnId);
    onClose();
    if (unchanged) return;
    if (blocked) {
      toast(blocked, { kind: 'warning' });
      return;
    }
    const changedColumn = toColumnId !== tile.columnId;
    // As above: the sheet is gone when the move finishes. Failures are toasted by the hook.
    moveCard.mutateAsync({ cardId, toColumnId, afterCardId }).then(
      () => {
        if (changedColumn) offerChildren([cardId], toColumnId);
      },
      () => {},
    );
    onMoved?.();
    const target = columns.find((c) => c.id === toColumnId);
    if (!changedColumn) return;
    if (target?.role === 'done') {
      toast(`Moved to ${target.name}`, { kind: 'success', action: { label: 'Add resolution', onClick: () => shell.openResolution(cardId) } });
    } else {
      toast(`Moved to ${target?.name ?? 'column'}`, { kind: 'success', durationMs: 2500 });
    }
  }

  if (askingDone && tile) {
    return tile.kind === 'work' && tile.childOpen > 0 ? (
      <CompleteWorkDialog card={tile} onClose={onClose} />
    ) : (
      <ResolveDialog cardId={cardId} mode="complete" onClose={onClose} />
    );
  }

  if (!tile) {
    return (
      <Modal title="Move card" variant="sheet" size="sm" onClose={onClose}>
        <div className="modal-body">
          <p>This card isn&apos;t on the board (it may be archived or in Trash).</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={selectedColumn ? `Move to ${selectedColumn.name}` : many ? `Move ${many.length} cards` : 'Move card'}
      variant="sheet"
      size="sm"
      onClose={onClose}
      initialFocus="panel"
    >
      <div className="modal-body move-sheet">
        {selectedColumn ? (
          <>
            <button type="button" className="btn btn-subtle move-back" onClick={() => setSelected(null)}>
              <ArrowLeft size={16} aria-hidden /> All columns
            </button>
            <div className="move-positions">
              <button ref={topRef} type="button" className="move-position" onClick={() => move(selectedColumn.id, 'top')}>
                <ArrowUpToLine size={20} aria-hidden />
                <span>Top</span>
              </button>
              <button type="button" className="move-position" onClick={() => move(selectedColumn.id, 'bottom')}>
                <ArrowDownToLine size={20} aria-hidden />
                <span>Bottom</span>
              </button>
            </div>
          </>
        ) : (
          <>
            {!many && doneColumn && tile.columnId !== doneColumn.id && (
              <>
                <button
                  type="button"
                  className="btn btn-success btn-block move-done"
                  disabled={tile.blockedBy > 0}
                  onClick={() => setAskingDone(true)}
                >
                  <CircleCheck size={18} aria-hidden /> Mark done
                </button>
                {tile.blockedBy > 0 && <p className="muted small blocked-hint">{blockedCompletionMessage(tile)}</p>}
              </>
            )}
            <ul ref={listRef} className="move-columns" aria-label="Columns">
              {columns.map((c) => {
                const current = !many && c.id === tile.columnId;
                const count = (groups.get(c.id) ?? []).length;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={cls('move-column', current && 'is-current')}
                      aria-current={current ? 'true' : undefined}
                      data-column-id={c.id}
                      onClick={() => setSelected(c.id)}
                    >
                      <span className="move-column-name">{c.name}</span>
                      {current && <span className="tag">Current</span>}
                      <span className="move-column-count">{count}</span>
                      <ChevronRight size={16} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
