// After work cards move to another column, offer to bring their tickets along:
// - to a column other than Done: their open tickets in other columns, with "Move them", which
//   moves them in one request, right under the work card;
// - into Done: their open tickets, with "Complete them".
//
// Pass only the cards that changed column. The callbacks use mutateAsync, so they still run when
// the caller (the Move to… sheet) has closed by the time the move finishes.

import { useQueryClient } from '@tanstack/react-query';
import type { BoardResponse, CardTile } from '@tt/shared';
import { useCallback } from 'react';
import { useCompleteCard, useMoveCards } from '../../api/cards';
import { errorMessage } from '../../api/errors';
import { qk } from '../../api/keys';
import { toast } from '../../lib/toast';
import { childrenLeftBehind } from './selection';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function useOfferChildren(): (movedIds: readonly number[], toColumnId: number) => void {
  const qc = useQueryClient();
  const { mutateAsync: moveCards } = useMoveCards();
  const { mutateAsync: completeCard } = useCompleteCard();
  return useCallback(
    (movedIds, toColumnId) => {
      const board = qc.getQueryData<BoardResponse>(qk.board);
      if (!board || movedIds.length === 0) return;
      const target = board.columns.find((c) => c.id === toColumnId);
      if (!target) return;

      if (target.role === 'done') {
        const works = movedIds
          .map((id) => board.cards.find((c) => c.id === id))
          .filter((c): c is CardTile => c !== undefined && c.kind === 'work' && c.childOpen > 0);
        if (works.length === 0) return;
        const n = works.reduce((sum, w) => sum + w.childOpen, 0);
        const message =
          works.length === 1
            ? `“${works[0]!.title}” is done. ${plural(n, 'ticket')} still open.`
            : `${works.length} work cards are done. ${plural(n, 'ticket')} still open.`;
        toast(message, {
          kind: 'info',
          action: {
            label: `Complete ${n === 1 ? 'it' : `all ${n}`}`,
            onClick: () => {
              // One work card after another: each completes its own tickets.
              works
                .reduce(
                  (done, w) => done.then((count) => completeCard({ id: w.id, includeChildren: true }).then((res) => count + res.completed.length)),
                  Promise.resolve(0),
                )
                .then(
                  (count) => toast(`Completed ${plural(count, 'ticket')}`, { kind: 'success' }),
                  (err: unknown) => toast(errorMessage(err), { kind: 'warning' }),
                );
            },
          },
        });
        return;
      }

      const kids = childrenLeftBehind(board, movedIds, toColumnId);
      if (kids.length === 0) return;
      const parents = new Set(kids.map((k) => k.parentId));
      // Right under their work card (the last one moved, when several went).
      const lastParent = [...movedIds].reverse().find((id) => parents.has(id)) ?? null;
      const n = kids.length;
      const tickets = plural(n, 'ticket');
      toast(`${parents.size === 1 ? 'Its' : 'Their'} ${tickets} ${n === 1 ? 'is' : 'are'} still in other columns. Move ${n === 1 ? 'it' : 'them'} to ${target.name} too?`, {
        kind: 'info',
        action: {
          label: n === 1 ? 'Move it' : 'Move them',
          onClick: () => {
            // A failure is toasted by useMoveCards itself.
            moveCards({ cardIds: kids.map((k) => k.id), toColumnId, afterCardId: lastParent }).then(
              () => toast(`Moved ${tickets} to ${target.name}`, { kind: 'success', durationMs: 2500 }),
              () => {},
            );
          },
        },
      });
    },
    [qc, moveCards, completeCard],
  );
}
