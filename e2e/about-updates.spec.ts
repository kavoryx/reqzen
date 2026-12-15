import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S68: About (version, licence, notes, privacy, notices, updates) and the versioned consent for hosted AI providers.
let launched: LaunchedApp;
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 } }); });
test.afterEach(async () => { await launched.close(); });

const openSection = async (l: LaunchedApp, title: RegExp) => {
  await l.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(l.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await l.page.locator('.settings-nav > button').filter({ has: l.page.locator('strong', { hasText: title }) }).click();
};

test('About shows the version, licence, release notes and privacy summary', async () => {
  const { page } = launched;
  await openSection(launched, /^About$/);
  const version = require('../release.config.json').version as string; // eslint-disable-line @typescript-eslint/no-require-imports
  await expect(page.getByTestId('about-name')).toHaveText('Reqzen');
  await expect(page.getByTestId('about-version')).toHaveText(`Version ${version}`);
  await expect(page.getByText('Licence: MIT')).toBeVisible();
  await expect(page.getByText(/Updates are checked only when you ask/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What is new' })).toBeVisible();
});

test('a build with no update feed says so plainly and offers no install', async () => {
  const { page } = launched;
  await openSection(launched, /^About$/);
  await expect(page.getByRole('status', { name: 'Update status' })).toContainText('not set up in this build');
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Install / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show third-party notices' }).click();
  await expect(page.getByText(/third-party notices|Third-party notices for Reqzen/i).first()).toBeVisible();
});

test('About can be found with Settings search', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('combobox', { name: 'Search settings' }).fill('rollback');
  await expect(page.getByRole('option').filter({ hasText: /Updates/ }).first()).toBeVisible();
});

test('choosing a hosted AI provider asks for consent first; declining keeps the local model, agreeing selects it and is remembered', async () => {
  const { page } = launched;
  await openSection(launched, /^AI model and provider$/);
  const select = page.locator('select[name="provider"]');
  await expect(select).toHaveValue('local');
  await select.selectOption('claude');
  const dialog = page.getByRole('dialog').filter({ hasText: 'Send data to a hosted AI provider?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('consent-body')).toContainText('Secrets are masked first');
  await expect(dialog).toContainText('Draft only. Review required by Legal, Compliance, or relevant Omnissa control owner.');
  await dialog.getByRole('button', { name: 'Use a local model instead' }).click();
  await expect(select).toHaveValue('local');

  await select.selectOption('claude');
  await page.getByRole('dialog').getByRole('button', { name: 'I agree' }).click();
  await expect(select).toHaveValue('claude');

  // Asked once per provider: choosing it again after going back to local does not ask again.
  await select.selectOption('local');
  await select.selectOption('claude');
  await expect(page.getByRole('dialog').filter({ hasText: 'Send data to a hosted AI provider?' })).toHaveCount(0);
  await expect(select).toHaveValue('claude');
  // The other hosted provider is a separate question.
  await select.selectOption('openai');
  await expect(page.getByRole('dialog').filter({ hasText: 'Send data to a hosted AI provider?' })).toBeVisible();
});
