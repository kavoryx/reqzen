import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S71: a removal can be undone from the notice or with the keyboard, and redone.
let launched: LaunchedApp;
const seedDone = (userData: string) => fs.writeFileSync(`${userData}/doc-agent-settings.json`, JSON.stringify({ firstRunCompleted: true }));
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: seedDone }); });
test.afterEach(async () => { await launched.close(); });

async function openVariables() {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: /^Variables/ }) }).first().click();
  await page.locator('[data-setting-id="variables.add"]').click();
  await page.getByLabel('Variable name').fill('region');
  await page.getByLabel('Shared value').fill('eu');
  await page.getByRole('button', { name: 'Save variable' }).click();
  return page.locator('.variable-row', { hasText: '{{region}}' });
}

test('removing a variable can be undone from the notice, then redone', async () => {
  await launched.page.clock.install();
  const row = await openVariables();
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await launched.page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(row).toHaveCount(1);
  const redo = launched.page.getByRole('status').getByRole('button', { name: 'Redo' });
  await expect(redo).toBeVisible();
  await launched.page.clock.fastForward(500);
  await redo.click();
  await expect(row).toHaveCount(0);
});

test('Ctrl or Cmd+Z undoes the last removal when no text field has focus', async () => {
  const row = await openVariables();
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
  await launched.page.locator('h2', { hasText: 'Variables' }).click();
  await launched.page.keyboard.press('ControlOrMeta+z');
  await expect(row).toHaveCount(1);
});
