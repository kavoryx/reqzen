import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// Settings › Scan rules: the choice made is the choice shown (the reported bug: Settings always came back on the first preset),
// the screen says which rules the next scan uses, and "Detect rules from a project folder" suggests the fitting preset.
const books = path.resolve(__dirname, '..', 'test', 'fixtures', 'graphql-spring-sample');
let launched: LaunchedApp;
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 } }); });
test.afterEach(async () => { await launched.close(); });

const openRules = async (l: LaunchedApp) => {
  await l.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(l.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await l.page.locator('.settings-nav > button').filter({ has: l.page.locator('strong', { hasText: /^Scan rules$/ }) }).click();
};
const leaveAndReturn = async (l: LaunchedApp) => {
  await l.page.locator('.settings-nav > button').filter({ has: l.page.locator('strong', { hasText: /^Appearance$/ }) }).click();
  await l.page.locator('.settings-nav > button').filter({ has: l.page.locator('strong', { hasText: /^Scan rules$/ }) }).click();
};

test('a fresh profile shows the defaults and says GraphQL rules are chosen per project', async () => {
  const { page } = launched;
  await openRules(launched);
  const panel = page.getByRole('status', { name: 'Scan rules in use' });
  await expect(panel).toContainText('Spring MVC');
  await expect(panel).toContainText('Automatic');
  await expect(page.getByRole('radio', { name: /^Spring/ })).toHaveAttribute('aria-checked', 'true');
});

test('the saved GraphQL preset is still selected after leaving Settings and coming back, and after a restart', async () => {
  const { page } = launched;
  await openRules(launched);
  await page.getByRole('radio', { name: /GraphQL · Spring/ }).click();
  await page.getByRole('button', { name: 'Load preset' }).click();
  await expect(page.locator('textarea.code-editor')).toHaveValue(/Spring for GraphQL/);
  await page.getByRole('button', { name: 'Save scan rules' }).click();
  await expect(page.getByText(/GraphQL scan rules saved: Spring for GraphQL/)).toBeVisible();

  await leaveAndReturn(launched);
  await expect(page.getByRole('radio', { name: /GraphQL · Spring/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: /GraphQL · Spring/ })).toContainText('In use');
  await expect(page.locator('textarea.code-editor')).toHaveValue(/Spring for GraphQL/);
  await expect(page.getByRole('status', { name: 'Scan rules in use' })).toContainText('Saved');

  const userData = launched.userData;
  await launched.app.close();
  launched = await launchApp({ size: { width: 1440, height: 1000 }, userData });
  await openRules(launched);
  await expect(launched.page.getByRole('radio', { name: /GraphQL · Spring/ })).toHaveAttribute('aria-checked', 'true');
  await expect(launched.page.getByRole('status', { name: 'Scan rules in use' })).toContainText('Spring for GraphQL');
});

test('a REST preset is remembered too, and an unsaved edit is not thrown away by leaving the section', async () => {
  const { page } = launched;
  await openRules(launched);
  await page.getByRole('radio', { name: /^NestJS/ }).click();
  await page.getByRole('button', { name: 'Load preset' }).click();
  await page.getByRole('button', { name: 'Save scan rules' }).click();
  await expect(page.getByText(/Scan rules saved: NestJS/)).toBeVisible();
  await leaveAndReturn(launched);
  await expect(page.getByRole('radio', { name: /^NestJS/ })).toHaveAttribute('aria-checked', 'true');
  const editor = page.locator('textarea.code-editor');
  await editor.fill((await editor.inputValue()).replace('NestJS (TypeScript)', 'NestJS edited'));
  await leaveAndReturn(launched);
  await expect(editor).toHaveValue(/NestJS edited/);
});

test('Detect rules from a project folder names the fitting preset and loads it on request', async () => {
  const { page } = launched;
  await openRules(launched);
  await launched.chooseFolder(books);
  await page.getByRole('button', { name: /Detect rules from a project folder/ }).click();
  const result = page.getByRole('status', { name: 'Detected scan rules' });
  await expect(result).toContainText('books-service');
  await expect(result).toContainText('Spring for GraphQL');
  await result.getByRole('button', { name: /Load GraphQL · Spring for GraphQL/ }).click();
  await expect(page.locator('textarea.code-editor')).toHaveValue(/Spring for GraphQL/);
  await expect(page.getByRole('radio', { name: /GraphQL · Spring/ })).toHaveAttribute('aria-checked', 'true');
});
