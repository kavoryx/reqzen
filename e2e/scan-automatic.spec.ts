import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// A project that holds Spring REST controllers and a Spring for GraphQL schema used to be scanned with only the one
// rule set chosen in Settings. Automatic mode (the default) reads both in one scan, shows what each project is made
// of, lets a part be left out, and can be switched back to "Only the rules I choose".
const orders = path.resolve(__dirname, '..', 'test', 'fixtures', 'mixed-spring-sample');
let launched: LaunchedApp;
test.afterEach(async () => { await launched.close(); });

async function openProjects(l: LaunchedApp) {
  await l.chooseFolder(orders);
  await l.page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(l.page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible();
}

test('Automatic mode scans the REST and the GraphQL part of one project in a single scan', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await openProjects(launched);
  const row = page.locator('.project-select-row', { hasText: 'orders-service' });
  await expect(row).toContainText('5 APIs');
  const stacks = page.getByRole('group', { name: /Parts of orders-service to scan/ });
  await expect(stacks.locator('[data-stack="rest"]')).toContainText('2 APIs');
  await expect(stacks.locator('[data-stack="graphql"]')).toContainText('3 APIs');
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  await expect(page.locator('.operation-row', { hasText: '/api/v1/orders/{orderId}' }).first()).toBeVisible();
  await expect(page.locator('.operation-row', { hasText: /cancelOrder/ }).first()).toBeVisible();
  await expect(page.locator('.operation-row')).toHaveCount(5);
});

test('a part of a project can be left out of the scan', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await openProjects(launched);
  await page.locator('[data-stack="graphql"] input').uncheck();
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  await expect(page.locator('.operation-row', { hasText: '/api/v1/orders/{orderId}' }).first()).toBeVisible();
  await expect(page.locator('.operation-row')).toHaveCount(2);
  await expect(page.locator('.operation-row', { hasText: /cancelOrder/ })).toHaveCount(0);
});

test('"Only the rules I choose" in Settings keeps to the chosen rules and the choice survives a restart', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  let { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /Scan rules/ }).first().click();
  const mode = page.locator('[data-setting-id="scan-rules.mode"] select');
  await expect(mode).toHaveValue('automatic');
  await mode.selectOption('chosen');
  await expect(mode).toHaveValue('chosen');
  const userData = launched.userData;
  await launched.close({ preserveUserData: true });
  launched = await launchApp({ userData, size: { width: 1440, height: 1000 } });
  page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /Scan rules/ }).first().click();
  await expect(page.locator('[data-setting-id="scan-rules.mode"] select')).toHaveValue('chosen');
  await page.getByRole('button', { name: 'Home' }).first().click();
  await openProjects(launched);
  await expect(page.getByRole('group', { name: /Parts of orders-service to scan/ })).toHaveCount(0);
});
