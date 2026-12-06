import { expect, test } from './helpers';

test('a label can take any color typed as hex', async ({ page, api: _api }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('menu', { name: 'Main menu' }).getByRole('menuitem', { name: 'Labels' }).click();
  const dialog = page.getByRole('dialog', { name: 'Labels' });

  const name = `Custom ${Date.now()}`;
  await dialog.getByRole('textbox', { name: 'New label name' }).fill(name);
  const hex = dialog.getByRole('textbox', { name: 'New label color: hex or rgb' });
  await hex.fill('#3A1F5C');
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add' }).click();

  const chip = dialog.locator('.label-rows .label-chip', { hasText: name });
  await expect(chip).toHaveCSS('background-color', 'rgb(58, 31, 92)');
  // Dark custom colors get light text.
  await expect(chip).toHaveClass(/on-dark/);
});
