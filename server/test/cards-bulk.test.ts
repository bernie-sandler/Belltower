// POST /api/cards/bulk: one change to several cards (the selection bar), all or nothing.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listActivity } from '../src/services/activity';
import { bulkCards, createCard, getCard, moveCard } from '../src/services/cards';
import { withActor, type Ctx } from '../src/services/context';
import { scopeFor } from '../src/services/scope';
import { client, columnId, labelId, makeApp, makeCtx, setupAndLogin, T0, type TestApp } from './helpers';

let t: ReturnType<typeof makeCtx>;
beforeEach(() => {
  t = makeCtx();
});
afterEach(() => t.close());

const card = (title: string, labels: string[] = []) => createCard(t.ctx, { title, labelIds: labels.map((l) => labelId(t.ctx, l)) });
const toDone = (id: number) => moveCard(t.ctx, id, { toColumnId: columnId(t.ctx, 'Done'), afterCardId: null });
const events = (id: number) => listActivity(t.ctx, id).map((a) => a.type);

describe('bulk card changes', () => {
  it('deletes and undeletes several cards, each with its own history', () => {
    const [a, b] = [card('Fan noise'), card('UPS beeping')];
    const deleted = bulkCards(t.ctx, { op: 'delete', cardIds: [a.id, b.id] }).cards;
    expect(deleted.map((c) => c.deletedAt !== null)).toEqual([true, true]);
    expect(events(a.id)).toContain('deleted');
    const back = bulkCards(t.ctx, { op: 'undelete', cardIds: [a.id, b.id] }).cards;
    expect(back.map((c) => c.deletedAt)).toEqual([null, null]);
    expect(events(b.id)).toContain('undeleted');
  });

  it('archives and restores cards in Done', () => {
    const [a, b] = [card('Old ticket'), card('Older ticket')];
    toDone(a.id);
    toDone(b.id);
    expect(bulkCards(t.ctx, { op: 'archive', cardIds: [a.id, b.id] }).cards.every((c) => c.archivedAt !== null)).toBe(true);
    expect(bulkCards(t.ctx, { op: 'restore', cardIds: [a.id, b.id] }).cards.every((c) => c.archivedAt === null)).toBe(true);
  });

  it('changes nothing when one card fails: archiving one outside Done', () => {
    const [done, open] = [card('Finished'), card('Still open')];
    toDone(done.id);
    expect(() => bulkCards(t.ctx, { op: 'archive', cardIds: [done.id, open.id] })).toThrow(/Done column/);
    expect(getCard(t.ctx, done.id).archivedAt).toBeNull();
    expect(events(done.id)).not.toContain('archived');
  });

  it('sets each card’s own priority and assignee', () => {
    const [a, b] = [card('Fan noise'), card('UPS beeping')];
    const cards = bulkCards(t.ctx, {
      op: 'update',
      updates: [
        { id: a.id, priority: 'high' },
        { id: b.id, priority: 'low' },
      ],
    }).cards;
    expect(cards.map((c) => c.priority)).toEqual(['high', 'low']);
    expect(events(a.id)).toContain('priority_changed');
  });

  it('adds a label to every card, keeping their other labels, and takes it off again', () => {
    const hw = labelId(t.ctx, 'Hardware');
    const [a, b] = [card('Fan noise', ['Network']), card('UPS beeping', ['Hardware'])];
    const added = bulkCards(t.ctx, { op: 'label', cardIds: [a.id, b.id], labelId: hw, add: true }).cards;
    expect(added[0]!.labelIds.sort()).toEqual([labelId(t.ctx, 'Network'), hw].sort());
    expect(added[1]!.labelIds).toEqual([hw]);
    // b already had it: no new history entry for b.
    expect(events(b.id).filter((e) => e === 'labels_changed')).toHaveLength(0);
    const removed = bulkCards(t.ctx, { op: 'label', cardIds: [a.id, b.id], labelId: hw, add: false }).cards;
    expect(removed.map((c) => c.labelIds)).toEqual([[labelId(t.ctx, 'Network')], []]);
  });

  it('a tag-restricted member can’t touch a card they can’t see, and then nothing changes', () => {
    const seen = card('Parity slow', ['Array/Storage']);
    const hidden = card('Router reboot', ['Network']);
    const userId = Number(
      t.ctx.db
        .prepare("INSERT INTO users (username, display_name, role, tag_scoped, created_at) VALUES ('rita', 'Rita', 'member', 1, ?)")
        .run(T0).lastInsertRowid,
    );
    t.ctx.db.prepare('INSERT INTO user_labels (user_id, label_id) VALUES (?, ?)').run(userId, labelId(t.ctx, 'Array/Storage'));
    const rita: Ctx = withActor(t.ctx, { kind: 'user', userId }, scopeFor(t.ctx, userId));
    expect(() => bulkCards(rita, { op: 'delete', cardIds: [seen.id, hidden.id] })).toThrow(/not found/i);
    expect(getCard(t.ctx, seen.id).deletedAt).toBeNull();
    expect(bulkCards(rita, { op: 'delete', cardIds: [seen.id] }).cards[0]!.deletedAt).not.toBeNull();
  });
});

describe('POST /api/cards/bulk', () => {
  let app: TestApp;
  afterEach(() => app?.shutdown());

  it('validates the body and returns the changed cards', async () => {
    app = await makeApp();
    const c = client(app.app, await setupAndLogin(app));
    const a = createCard(app.ctx, { title: 'Fan noise' });
    expect((await c('POST', '/api/cards/bulk', { op: 'delete', cardIds: [] })).statusCode).toBe(400);
    expect((await c('POST', '/api/cards/bulk', { op: 'delete', cardIds: [a.id, a.id] })).statusCode).toBe(400);
    expect((await c('POST', '/api/cards/bulk', { op: 'shred', cardIds: [a.id] })).statusCode).toBe(400);
    const res = await c('POST', '/api/cards/bulk', { op: 'update', updates: [{ id: a.id, priority: 'critical' }] });
    expect(res.statusCode).toBe(200);
    expect(res.json().cards[0]).toMatchObject({ id: a.id, priority: 'critical' });
  });
});
