// Ctrl/⌘+Z undoes your last change in this tab; Ctrl/⌘+Shift+Z redoes it.

import { column, dragTo, expect, test, tileByTitle, unique } from './helpers';

test('undo a new card, then redo it', async ({ page, api }) => {
  const title = unique('Undo me');
  await page.goto('/');
  await column(page, 'Triage').getByRole('button', { name: 'Add a card' }).click();
  await page.getByLabel('New card title').fill(title);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Close composer' }).click();
  await expect(tileByTitle(page, title)).toBeVisible();
  const id = (await api.board()).cards.find((c) => c.title === title)!.id;

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText(`Undid: created “${title}”`)).toBeVisible();
  await expect(tileByTitle(page, title)).toHaveCount(0);
  await expect.poll(async () => (await api.board()).cards.some((c) => c.id === id)).toBe(false);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(tileByTitle(page, title)).toBeVisible();
  await expect.poll(async () => (await api.board()).cards.some((c) => c.id === id)).toBe(true); // same card, out of Trash
});

test('undo a move puts the card back', async ({ page, api }) => {
  const card = await api.createCard({ title: unique('Move and back') });
  const triage = await api.columnId('Triage');
  await page.goto('/');
  await dragTo(page, tileByTitle(page, card.title), column(page, 'In Progress'));
  await expect.poll(async () => (await api.board()).cards.find((c) => c.id === card.id)?.columnId).toBe(await api.columnId('In Progress'));

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText(`Undid: moved “${card.title}” to In Progress`)).toBeVisible();
  await expect.poll(async () => (await api.board()).cards.find((c) => c.id === card.id)?.columnId).toBe(triage);
});

test('undo two edits with the card open, one after the other', async ({ page, api }) => {
  const card = await api.createCard({ title: unique('Old name') });
  const title = async () => (await api.board()).cards.find((c) => c.id === card.id)?.title;
  await page.goto(`/cards/${card.id}`);
  for (const suffix of [' (new)', ' (newer)']) {
    await page.locator('.card-title-btn').click();
    await page.locator('.card-title-input').fill(`${card.title}${suffix}`);
    await page.keyboard.press('Enter');
    await expect(page.locator('.card-title')).toContainText(suffix.trim());
  }

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(title).toBe(`${card.title} (new)`);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(title).toBe(card.title);
  await expect(page.locator('.card-title')).not.toContainText('(new)');
});
