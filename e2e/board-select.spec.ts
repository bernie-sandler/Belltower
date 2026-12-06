// The card menu (right-click with a mouse, ⋯ on touch screens), multi-select with Ctrl/⌘-click,
// and a work card's tickets offered to follow it to another column.

import type { Locator } from '@playwright/test';
import { column, dragTo, expect, test, tileByTitle, unique } from './helpers';

// A scroll closes an open menu, so scroll the tile into view and let its scroll events pass first.
async function scrolledTo(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

test('right-click opens the card menu at the pointer; there is no ⋯ with a mouse', async ({ page, api }) => {
  const card = await api.createCard({ title: unique('Right-click me') });
  await page.goto('/');
  const tile = tileByTitle(page, card.title);
  await expect(tile).toBeVisible();
  await expect(tile.getByRole('button', { name: /^Actions for/ })).toBeHidden();

  await scrolledTo(tile);
  await tile.click({ button: 'right', position: { x: 40, y: 12 } });
  const menu = page.getByRole('menu', { name: `Actions for “${card.title}”` });
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  const tileBox = (await tile.boundingBox())!;
  expect(Math.abs(box.x - (tileBox.x + 40))).toBeLessThan(12);

  await menu.getByRole('menuitem', { name: 'Move to…' }).click();
  await page.getByRole('dialog', { name: 'Move card' }).getByRole('button', { name: /^In Progress/ }).click();
  await page.getByRole('button', { name: 'Top' }).click();
  await expect.poll(async () => (await api.board()).cards.find((c) => c.id === card.id)?.columnId).toBe(await api.columnId('In Progress'));
});

test('Ctrl/⌘-click selects cards; dragging one moves them all; Esc clears', async ({ page, api }) => {
  const a = await api.createCard({ title: unique('Pick A') });
  const b = await api.createCard({ title: unique('Pick B') });
  await page.goto('/');
  await tileByTitle(page, a.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, b.title).click({ modifiers: ['ControlOrMeta'] });
  await expect(page).toHaveURL(/\/$/); // selecting doesn't open the card
  const bar = page.getByRole('region', { name: 'Selected cards' });
  await expect(bar).toContainText('2 selected');

  await dragTo(page, tileByTitle(page, b.title), column(page, 'In Progress'));
  const inProgress = await api.columnId('In Progress');
  await expect.poll(async () => (await api.board()).cards.filter((c) => c.id === a.id || c.id === b.id).map((c) => c.columnId)).toEqual([inProgress, inProgress]);
  // Kept in order, together.
  const order = (await api.board()).cards.filter((c) => c.columnId === inProgress).sort((x, y) => x.position - y.position).map((c) => c.id);
  expect(order.indexOf(b.id)).toBe(order.indexOf(a.id) + 1);
  await expect(bar).toBeHidden(); // a move clears the selection

  // Clicks right after a drop are ignored (lib/dragging.ts justDropped), so wait that out.
  await page.waitForTimeout(300);
  await tileByTitle(page, a.title).click({ modifiers: ['ControlOrMeta'] });
  await expect(bar).toContainText('1 selected');
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});

test('a work card moved to another column offers to bring its tickets', async ({ page, api }) => {
  const work = await api.createCard({ title: unique('Rebuild array'), kind: 'work' });
  const kid = await api.createCard({ title: unique('Order disks'), parentId: work.id });
  await page.goto('/');
  await dragTo(page, tileByTitle(page, work.title), column(page, 'In Progress'));
  const toastAction = page.getByRole('button', { name: 'Move it' });
  await expect(page.getByText(/Its 1 ticket is still in other columns/)).toBeVisible();
  await toastAction.click();
  await expect.poll(async () => (await api.board()).cards.find((c) => c.id === kid.id)?.columnId).toBe(await api.columnId('In Progress'));
});

test('on a phone the ⋯ button opens the card menu, with Select @mobile', async ({ page, api }, testInfo) => {
  test.skip(testInfo.project.name !== 'iphone', 'the ⋯ button only shows on touch screens');
  const card = await api.createCard({ title: unique('Tap menu') });
  await page.goto('/');
  const menuButton = tileByTitle(page, card.title).getByRole('button', { name: `Actions for “${card.title}”` });
  await scrolledTo(menuButton);
  await menuButton.click();
  await page.getByRole('menu').getByRole('menuitem', { name: /^Select/ }).click();
  await expect(page.getByRole('region', { name: 'Selected cards' })).toContainText('1 selected');
  await page.getByRole('region', { name: 'Selected cards' }).getByRole('button', { name: 'Clear' }).click();
});

test('Move to… for a selection moves them all and offers a work card’s tickets', async ({ page, api }) => {
  const work = await api.createCard({ title: unique('Swap UPS'), kind: 'work' });
  const kid = await api.createCard({ title: unique('Buy battery'), parentId: work.id });
  const other = await api.createCard({ title: unique('Label cables') });
  await page.goto('/');
  await tileByTitle(page, work.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, other.title).click({ modifiers: ['ControlOrMeta'] });
  const bar = page.getByRole('region', { name: 'Selected cards' });
  await bar.getByRole('button', { name: 'Move to…' }).click();
  await page.getByRole('dialog', { name: 'Move 2 cards' }).getByRole('button', { name: /^In Progress/ }).click();
  await page.getByRole('button', { name: 'Top' }).click();

  const inProgress = await api.columnId('In Progress');
  await expect(page.getByText('Moved 2 cards to In Progress')).toBeVisible();
  await expect(bar).toBeHidden();
  await page.getByRole('button', { name: 'Move it' }).click();
  await expect.poll(async () => (await api.board()).cards.filter((c) => [work.id, other.id, kid.id].includes(c.id)).map((c) => c.columnId)).toEqual([inProgress, inProgress, inProgress]);
});

test('a selection moved into Done offers to complete a work card’s open tickets', async ({ page, api }) => {
  const work = await api.createCard({ title: unique('Retire old NAS'), kind: 'work' });
  const kid = await api.createCard({ title: unique('Wipe disks'), parentId: work.id });
  const other = await api.createCard({ title: unique('Update DNS') });
  await page.goto('/');
  await tileByTitle(page, work.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, other.title).click({ modifiers: ['ControlOrMeta'] });
  await dragTo(page, tileByTitle(page, other.title), column(page, 'Done'));

  await expect(page.getByText(`“${work.title}” is done. 1 ticket still open.`)).toBeVisible();
  await page.getByRole('button', { name: 'Complete it' }).click();
  await expect(page.getByText('Completed 1 ticket')).toBeVisible();
  const done = await api.columnId('Done');
  await expect.poll(async () => (await api.board()).cards.find((c) => c.id === kid.id)?.columnId).toBe(done);
});

test('a selection dragged down its own column lands below the card it was dropped on', async ({ page, api }) => {
  const made = [];
  for (const t of ['Down X', 'Down Y', 'Down Z']) made.push(await api.createCard({ title: unique(t) }));
  const ids = made.map((c) => c.id);
  const order = async () => {
    const cards = (await api.board()).cards.filter((c) => ids.includes(c.id));
    return cards.sort((a, b) => a.position - b.position).map((c) => c.id);
  };
  const [x, y, z] = (await order()).map((id) => made.find((c) => c.id === id)!);
  await page.goto('/');
  await tileByTitle(page, x!.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, y!.title).click({ modifiers: ['ControlOrMeta'] });

  const from = tileByTitle(page, y!.title);
  const to = tileByTitle(page, z!.title);
  await scrolledTo(to);
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.75, { steps: 20 });
  await page.mouse.up();

  await expect.poll(order).toEqual([z!.id, x!.id, y!.id]);
});

type CardInfo = { priority: string | null; labelIds: number[]; deletedAt: string | null; archivedAt: string | null };
const cardInfo = (api: { call: <T>(m: 'GET', u: string) => Promise<T> }, id: number) => api.call<CardInfo>('GET', `/api/cards/${id}`);

test('Delete… on a selection moves them all to Trash; Ctrl+Z brings them back', async ({ page, api }) => {
  const cards = await Promise.all(['Bulk A', 'Bulk B', 'Bulk C'].map((t) => api.createCard({ title: unique(t) })));
  await page.goto('/');
  for (const c of cards) await tileByTitle(page, c.title).click({ modifiers: ['ControlOrMeta'] });
  const bar = page.getByRole('region', { name: 'Selected cards' });
  await expect(bar).toContainText('3 selected');
  await bar.getByRole('button', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: 'Delete 3 cards?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('3 cards moved to Trash')).toBeVisible();
  for (const c of cards) await expect(tileByTitle(page, c.title)).toBeHidden();
  await expect(bar).toBeHidden();
  expect((await cardInfo(api, cards[0]!.id)).deletedAt).not.toBeNull();

  await page.keyboard.press('ControlOrMeta+z');
  for (const c of cards) await expect(tileByTitle(page, c.title)).toBeVisible();
  await expect.poll(async () => (await Promise.all(cards.map((c) => cardInfo(api, c.id)))).map((c) => c.deletedAt)).toEqual([null, null, null]);
});

test('Priority and Labels set every selected card; a label they all have comes off again', async ({ page, api }) => {
  const a = await api.createCard({ title: unique('Bulk prio A') });
  const b = await api.createCard({ title: unique('Bulk prio B') });
  const label = (await api.call<{ labels: { id: number; name: string }[] }>('GET', '/api/board')).labels[0]!;
  await page.goto('/');
  await tileByTitle(page, a.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, b.title).click({ modifiers: ['ControlOrMeta'] });
  const bar = page.getByRole('region', { name: 'Selected cards' });

  await bar.getByRole('button', { name: 'Priority' }).click();
  await page.getByRole('menu', { name: 'Priority of 2 cards' }).getByRole('menuitem', { name: 'High' }).click();
  await expect.poll(async () => (await Promise.all([a, b].map((c) => cardInfo(api, c.id)))).map((c) => c.priority)).toEqual(['high', 'high']);

  await bar.getByRole('button', { name: 'Labels' }).click();
  await page.getByRole('menu', { name: 'Labels of 2 cards' }).getByRole('menuitem', { name: label.name }).click();
  await expect.poll(async () => (await Promise.all([a, b].map((c) => cardInfo(api, c.id)))).map((c) => c.labelIds.includes(label.id))).toEqual([true, true]);
  await bar.getByRole('button', { name: 'Labels' }).click();
  await page.getByRole('menu', { name: 'Labels of 2 cards' }).getByRole('menuitem', { name: label.name }).click();
  await expect.poll(async () => (await Promise.all([a, b].map((c) => cardInfo(api, c.id)))).map((c) => c.labelIds.includes(label.id))).toEqual([false, false]);
  await expect(bar).toContainText('2 selected'); // edits keep the selection
});

test('Archive shows only when every selected card is in Done', async ({ page, api }) => {
  const done = await api.columnId('Done');
  const a = await api.createCard({ title: unique('Bulk done A') });
  const b = await api.createCard({ title: unique('Bulk done B') });
  const open = await api.createCard({ title: unique('Bulk open') });
  for (const c of [a, b]) await api.call('POST', `/api/cards/${c.id}/move`, { toColumnId: done, afterCardId: null });
  await page.goto('/');
  const bar = page.getByRole('region', { name: 'Selected cards' });
  await tileByTitle(page, a.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, open.title).click({ modifiers: ['ControlOrMeta'] });
  await expect(bar.getByRole('button', { name: 'Delete…' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Archive' })).toBeHidden();
  await tileByTitle(page, open.title).click({ modifiers: ['ControlOrMeta'] });
  await tileByTitle(page, b.title).click({ modifiers: ['ControlOrMeta'] });
  await bar.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByText('2 cards archived')).toBeVisible();
  await expect.poll(async () => (await Promise.all([a, b].map((c) => cardInfo(api, c.id)))).every((c) => c.archivedAt !== null)).toBe(true);
});

test('on a phone the selection’s actions fold into one menu @mobile', async ({ page, api }, testInfo) => {
  test.skip(testInfo.project.name !== 'iphone', 'the Actions menu is for narrow screens');
  const card = await api.createCard({ title: unique('Bulk phone') });
  await page.goto('/');
  const menuButton = tileByTitle(page, card.title).getByRole('button', { name: `Actions for “${card.title}”` });
  await scrolledTo(menuButton);
  await menuButton.click();
  await page.getByRole('menu').getByRole('menuitem', { name: /^Select/ }).click();
  const bar = page.getByRole('region', { name: 'Selected cards' });
  const box = (await bar.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await bar.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menu', { name: 'Actions for 1 card' }).getByRole('menuitem', { name: 'Priority…' }).click();
  await page.getByRole('menu', { name: 'Priority of 1 card' }).getByRole('menuitem', { name: 'Low' }).click();
  await expect.poll(async () => (await cardInfo(api, card.id)).priority).toBe('low');
});
