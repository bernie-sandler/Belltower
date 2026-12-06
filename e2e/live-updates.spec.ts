// Live updates: a change made elsewhere shows up in an open card at once, well before the next
// 15-second poll, because the server pushes "something changed" over /api/events.

import { expect, test, unique } from './helpers';

test('an open card shows an edit made in another browser within a moment', async ({ page, api }) => {
  const card = await api.createCard({ title: unique('Live title') });
  await page.goto(`/cards/${card.id}`);
  await expect(page.locator('.card-title')).toContainText(card.title);
  // The stream is open once its first event has arrived; give it a moment.
  await page.waitForTimeout(500);

  const current = await api.call<{ version: number }>('GET', `/api/cards/${card.id}`);
  await api.call('PATCH', `/api/cards/${card.id}`, { expectedVersion: current.version, title: `${card.title} (from elsewhere)`, description: 'Typed on the laptop' });

  await expect(page.locator('.card-title')).toContainText('(from elsewhere)', { timeout: 4000 });
  await expect(page.getByText('Typed on the laptop')).toBeVisible({ timeout: 4000 });
});
