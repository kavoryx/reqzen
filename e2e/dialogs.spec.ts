import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S51: one confirmation component with Cancel as the default, and context menus that work by mouse and keyboard.
let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  await launched.page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

test('a right-click on a catalog row opens a menu; arrows move, Escape closes and returns focus', async () => {
  const page = launched.page;
  const row = page.locator('.operation-row').first();
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Actions' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Open request' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Copy path' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Hide from catalog' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('the Menu key and Shift+F10 open the same menu from the keyboard', async () => {
  const page = launched.page;
  const row = page.locator('.operation-row').first();
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'Actions' })).toBeVisible();
  await page.keyboard.press('Escape');
  await row.focus();
  await page.keyboard.press('ContextMenu');
  await expect(page.getByRole('menu', { name: 'Actions' })).toBeVisible();
});

test('a menu item runs its action: Open request opens the request', async () => {
  const page = launched.page;
  await page.locator('.operation-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open request' }).click();
  await expect(page.getByRole('button', { name: /^Send/ })).toBeVisible();
});

test('removing the loaded snapshot asks first, Cancel is the default, and Cancel changes nothing', async () => {
  const page = launched.page;
  await launched.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('snapshot.remove')?.click(); });
  const sure = page.getByRole('dialog', { name: 'Remove this snapshot?' });
  await expect(sure).toBeVisible();
  await expect(sure.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await sure.getByRole('button', { name: 'Cancel' }).click();
  await expect(sure).toHaveCount(0);
  await expect(page.locator('.operation-row').first()).toBeVisible();
});
