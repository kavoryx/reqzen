import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S18: search the Settings registry, jump to a control, and open one from a deep link or the command palette.
let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

// Scope to the results list: Settings pages also contain native <select> options.
const resultOptions = (page: LaunchedApp['page']) => page.getByRole('listbox', { name: 'Matching settings' }).getByRole('option');
const activeSettingId = (page: LaunchedApp['page']) => page.evaluate(() => document.activeElement?.closest('[data-setting-id]')?.getAttribute('data-setting-id') ?? '');

test('"/" focuses the search, typing lists results with breadcrumbs, Enter focuses the control', async () => {
  const { page } = launched;
  await page.locator('.settings-nav').focus().catch(() => undefined);
  await page.keyboard.press('/');
  const box = page.getByRole('combobox', { name: 'Search settings' });
  await expect(box).toBeFocused();
  await box.fill('token');
  const options = resultOptions(page);
  await expect(options.first()).toContainText('Add token type');
  await expect(options.first()).toContainText('Token types');
  await expect(page.getByRole('status').filter({ hasText: /results?$/ })).toBeVisible();
  await box.press('Enter');
  await expect(page.locator('.settings-nav > button.active')).toContainText('Token types');
  await expect.poll(() => activeSettingId(page)).toBe('tokens.add');
  await expect(box).toHaveValue('');
});

test('the rail shows match counts and dims sections without matches; Escape clears', async () => {
  const { page } = launched;
  const box = page.getByRole('combobox', { name: 'Search settings' });
  await box.fill('token');
  await expect(page.locator('.settings-nav > button.no-match').first()).toBeVisible();
  await expect(page.locator('.settings-nav > button', { hasText: 'Token types' }).locator('.settings-count')).not.toHaveText('0');
  await box.press('Escape');
  await expect(box).toHaveValue('');
  await expect(page.locator('.settings-count')).toHaveCount(0);
  await expect(page.locator('.settings-nav > button.no-match')).toHaveCount(0);
});

test('no match shows suggestions, and no AI button while the chat agent is off', async () => {
  const { page } = launched;
  await page.getByRole('combobox', { name: 'Search settings' }).fill('zzzzzzzz');
  await expect(page.getByText(/No setting matches/)).toBeVisible();
  await expect(page.getByText(/Try “token”, “environment” or “theme”/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask AI to find it' })).toHaveCount(0);
});

test('typing "ask before" lists Environments › Ask before sending first', async () => {
  const { page } = launched;
  await page.getByRole('combobox', { name: 'Search settings' }).fill('ask before');
  await expect(resultOptions(page).first()).toContainText('Ask before sending');
  await expect(resultOptions(page).first()).toContainText('Environments');
});

test('a deep link opens the section and focuses the control', async () => {
  const { page } = launched;
  await page.evaluate(() => { window.location.hash = '#settings/ai/request-planning'; });
  await expect(page.locator('.settings-nav > button.active')).toContainText('AI model and provider');
  await expect.poll(() => activeSettingId(page)).toBe('ai.request-planning');
});

test('the command palette lists settings as "Setting ›" and opens one', async () => {
  const { page } = launched;
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: /Search commands/ }).fill('request planning');
  const item = page.getByRole('option', { name: /^Setting › Request planning/ }).first();
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.locator('.settings-nav > button.active')).toContainText('AI model and provider');
  await expect.poll(() => activeSettingId(page)).toBe('ai.request-planning');
});
