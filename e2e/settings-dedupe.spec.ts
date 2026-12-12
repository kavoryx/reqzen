import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S20: the AI and scan pages point to the Documentation page instead of repeating its controls.
let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

const nav = (page: Page, title: RegExp) => page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: title }) }).first();

test('AI page links to the Documentation controls instead of repeating them', async () => {
  const { page } = launched;
  await nav(page, /^AI model/).click();
  await expect(page.locator('[data-setting-id="ai.generate-after-scan"]')).toHaveCount(0);
  await page.getByTestId('docs-settings-link').getByRole('button', { name: 'Documentation page' }).click();
  await expect(page.locator('[data-setting-id="documentation.generate-after-scan"]')).toBeVisible();
});

test('search finds one "Write descriptions after scanning" and it opens the Documentation page', async () => {
  const { page } = launched;
  await page.getByRole('combobox', { name: 'Search settings' }).fill('write descriptions after scanning');
  const options = page.getByRole('listbox', { name: 'Matching settings' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('Documentation');
});
