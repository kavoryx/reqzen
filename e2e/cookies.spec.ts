import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S60: cookies a server sets are kept per environment, sent back to the same address, listed without values, and can be cleared.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1440, height: 1100 } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

const healthRequests = () => workspace.rest.requests.filter((r) => (r as { path: string }).path === '/gateway/health') as Array<{ headers: Record<string, string> }>;

async function sendHealth() {
  const { page } = launched;
  await openOperation(page, '/health');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await page.getByRole('button', { name: 'Close request' }).click();
}

test('a cookie the server sets is sent back on the next request to the same address', async () => {
  await sendHealth();
  expect(healthRequests()[0].headers.cookie).toBeUndefined();
  await sendHealth();
  expect(healthRequests()[1].headers.cookie).toBe('sid=FAKE-FIXTURE-COOKIE');
});

test('the environment lists its cookies without their values and can clear them', async () => {
  const { page } = launched;
  await sendHealth();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /^Environments/ }).click();
  await page.locator('details.cookie-panel > summary').first().click();
  const list = page.getByRole('list', { name: /^Cookies for/ }).first();
  await expect(list).toContainText('sid');
  await expect(page.locator('details.cookie-panel').first()).not.toContainText('FAKE-FIXTURE-COOKIE');
  await page.getByRole('button', { name: 'Clear cookies' }).first().click();
  await expect(page.getByText('No cookies yet.').first()).toBeVisible();
});
