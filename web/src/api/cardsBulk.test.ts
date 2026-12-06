import { QueryClient } from '@tanstack/react-query';
import type { BoardResponse, BulkCardsBody, CardTile } from '@tt/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allHaveLabel } from '../components/board/SelectionBar';
import { resetUndo, runMutation, undo, undoDepth } from '../lib/undo';
import { bulkCardsMutation } from './cards';
import { qk } from './keys';

const tile = (id: number, over: Partial<CardTile>): CardTile =>
  ({ id, title: `Card ${id}`, columnId: 1, position: id, priority: null, assigneeId: null, labelIds: [], version: 1, linkCount: 0, ...over }) as CardTile;

let qc: QueryClient;
let sent: BulkCardsBody[];

beforeEach(() => {
  resetUndo();
  sent = [];
  qc = new QueryClient();
  qc.setQueryData<BoardResponse>(qk.board, {
    columns: [],
    labels: [],
    cards: [tile(1, { priority: 'low', labelIds: [7] }), tile(2, { priority: 'high' })],
  } as unknown as BoardResponse);
  // The server: applies an update to the cached tiles and returns them.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as BulkCardsBody;
      sent.push(body);
      const board = qc.getQueryData<BoardResponse>(qk.board)!;
      const cards =
        body.op === 'update'
          ? body.updates.map(({ id, ...f }) => ({ ...board.cards.find((c) => c.id === id)!, ...f }))
          : body.op === 'label'
            ? body.cardIds.map((id) => {
                const c = board.cards.find((t) => t.id === id)!;
                return { ...c, labelIds: body.add ? [...new Set([...c.labelIds, body.labelId])] : c.labelIds.filter((l) => l !== body.labelId) };
              })
            : [];
      return new Response(JSON.stringify({ cards }), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const priorities = () => qc.getQueryData<BoardResponse>(qk.board)!.cards.map((c) => c.priority);

describe('bulk changes and undo', () => {
  it('records one undo entry that puts each card’s own old value back', async () => {
    await runMutation(qc, bulkCardsMutation(qc, true), { op: 'update', updates: [{ id: 1, priority: 'critical' }, { id: 2, priority: 'critical' }] });
    expect(priorities()).toEqual(['critical', 'critical']);
    expect(undoDepth().undo).toBe(1);
    await undo();
    expect(sent.at(-1)).toEqual({ op: 'update', updates: [{ id: 1, priority: 'low' }, { id: 2, priority: 'high' }] });
    expect(priorities()).toEqual(['low', 'high']);
  });

  it('leaves cards that already had the value out of the undo', async () => {
    await runMutation(qc, bulkCardsMutation(qc, true), { op: 'update', updates: [{ id: 1, priority: 'high' }, { id: 2, priority: 'high' }] });
    await undo();
    expect(sent.at(-1)).toEqual({ op: 'update', updates: [{ id: 1, priority: 'low' }] });
  });

  it('undoes a label added to all as each card’s old label set', async () => {
    await runMutation(qc, bulkCardsMutation(qc, true), { op: 'label', cardIds: [1, 2], labelId: 7, add: true });
    await undo();
    // Card 1 had it already: only card 2 goes back.
    expect(sent.at(-1)).toEqual({ op: 'update', updates: [{ id: 2, labelIds: [] }] });
  });

  it('undoes a delete with an undelete of the same cards', async () => {
    await runMutation(qc, bulkCardsMutation(qc, true), { op: 'delete', cardIds: [1, 2] });
    await undo();
    expect(sent.at(-1)).toEqual({ op: 'undelete', cardIds: [1, 2] });
  });
});

describe('stale card views', () => {
  it('undo reads the board when a card view in the cache is older', async () => {
    // A card view opened earlier, at version 1 and Medium; the board has since seen version 3, Low.
    qc.setQueryData(qk.card(1), { ...tile(1, { priority: 'medium' }), version: 1 });
    qc.setQueryData<BoardResponse>(qk.board, (b) => ({ ...b!, cards: b!.cards.map((c) => (c.id === 1 ? { ...c, version: 3 } : c)) }));
    await runMutation(qc, bulkCardsMutation(qc, true), { op: 'update', updates: [{ id: 1, priority: 'high' }] });
    await undo();
    expect(sent.at(-1)).toEqual({ op: 'update', updates: [{ id: 1, priority: 'low' }] });
  });
});

describe('allHaveLabel', () => {
  it('is true only when every card carries the label', () => {
    expect(allHaveLabel([{ labelIds: [1, 2] }, { labelIds: [2] }], 2)).toBe(true);
    expect(allHaveLabel([{ labelIds: [1, 2] }, { labelIds: [] }], 2)).toBe(false);
    expect(allHaveLabel([], 2)).toBe(false);
  });
});
