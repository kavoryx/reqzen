import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S21: GraphQL rule presets in the scan-rules editor, problems shown inline, REST rules untouched.
let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await launched.page.locator('.settings-nav > button').filter({ has: launched.page.locator('strong', { hasText: /^Scan rules$/ }) }).click();
});
test.afterEach(async () => { await launched.close(); });

test('a GraphQL preset loads into the editor, broken rules list problems, a good set saves', async () => {
  const { page } = launched;
  await page.getByRole('radio', { name: /GraphQL · DGS/ }).click();
  await page.getByRole('button', { name: 'Load preset' }).click();
  const editor = page.locator('textarea.code-editor');
  await expect(editor).toHaveValue(/"kind": "graphql"/);

  const broken = (await editor.inputValue()).replace('"query": "Query"', '"query": ""');
  await editor.fill(broken);
  await page.getByRole('button', { name: 'Save scan rules' }).click();
  await expect(page.getByRole('alert', { name: 'Rule set problems' })).toContainText('query root type');

  await page.getByRole('button', { name: 'Load preset' }).click();
  await page.getByRole('button', { name: 'Save scan rules' }).click();
  await expect(page.getByRole('alert', { name: 'Rule set problems' })).toHaveCount(0);
  await expect(editor).toHaveValue(/Netflix DGS/);
});

test('REST presets still load as before', async () => {
  const { page } = launched;
  await page.getByRole('radio', { name: /^NestJS/ }).click();
  await page.getByRole('button', { name: 'Load preset' }).click();
  const text = await page.locator('textarea.code-editor').inputValue();
  expect(text).not.toContain('"kind"');
  expect(text).toContain('mappings');
});
