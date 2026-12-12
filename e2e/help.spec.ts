import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S73: help works offline from the keyboard, explains every error, and can replay the sample tour.
let launched: LaunchedApp;
const seedDone = (userData: string) => fs.writeFileSync(`${userData}/doc-agent-settings.json`, JSON.stringify({ firstRunCompleted: true }));
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: seedDone }); });
test.afterEach(async () => { await launched.close(); });

const open = () => launched.page.keyboard.press(process.platform === 'darwin' ? 'Meta+/' : 'F1');

test('the help shortcut opens a panel that finds an error explanation and a setting', async () => {
  const { page } = launched;
  await open();
  const panel = page.getByRole('dialog', { name: 'Help' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Search help').fill('certificate expired');
  await panel.getByRole('button', { name: /server certificate has expired/i }).click();
  await expect(panel.getByRole('article')).toContainText('Why this happens');
  await expect(panel.getByRole('article')).toContainText('What to do');
  await panel.getByRole('button', { name: 'Back to results' }).click();
  await panel.getByLabel('Search help').fill('backup');
  await expect(panel.getByRole('list', { name: 'Help results' })).toContainText('Setting');
});

test('an error code typed exactly opens its explanation, and Escape closes the panel', async () => {
  const { page } = launched;
  await open();
  const panel = page.getByRole('dialog', { name: 'Help' });
  await panel.getByLabel('Search help').fill('E_PLAN_CYCLE');
  await expect(panel.getByRole('list', { name: 'Help results' }).getByRole('button').first()).toContainText('depend on each other');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('Replay the sample tour starts the sample with the tour at the beginning', async () => {
  const { page } = launched;
  await open();
  await page.getByRole('dialog', { name: 'Help' }).getByRole('button', { name: 'Replay the sample tour' }).click();
  await expect(page.getByRole('complementary', { name: 'Sample tour' })).toContainText('0 of 5');
});
