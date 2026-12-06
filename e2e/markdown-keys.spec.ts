import { expect, test } from './helpers';

test('Markdown shortcuts format the description, and the field’s own undo takes them back', async ({ page, api: _api }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  await page.getByRole('menuitem', { name: /Blank ticket/ }).click();
  const description = page.getByRole('dialog', { name: 'New ticket' }).getByRole('textbox', { name: 'Description' });
  await description.fill('fix the fan');

  await description.press('ControlOrMeta+a');
  await description.press('ControlOrMeta+b');
  await expect(description).toHaveValue('**fix the fan**');
  await description.press('ControlOrMeta+z');
  await expect(description).toHaveValue('fix the fan');

  await description.press('ControlOrMeta+a');
  await description.press('ControlOrMeta+Shift+Digit8');
  await expect(description).toHaveValue('- fix the fan');
});
