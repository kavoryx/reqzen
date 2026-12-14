import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S58: capture a value from one response and use it in the next request, with a preview of the resolved values.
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

async function authNone() {
  const auth = launched.page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
}

test('a value captured from a list response is used in the next request, with a preview', async () => {
  const { page } = launched;
  await openOperation(page, '/shop/v1/items', 'GET');
  await authNone();
  const required = page.getByPlaceholder('integer').first();
  if (await required.count()) await required.fill('1');
  await page.locator('details.capture-panel > summary').click();
  const form = page.getByRole('group', { name: 'Add a capture rule' });
  await form.getByLabel('Name').fill('itemId');
  await form.getByLabel('Path in the JSON body').fill('items[0].id');
  await form.getByRole('button', { name: 'Save capture rule' }).click();
  await expect(page.getByRole('list', { name: 'Capture rules for this request' })).toContainText('itemId');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await expect(page.locator('.capture-last')).toContainText('Captured from the last response: itemId');
  await expect(page.getByRole('list', { name: 'Captured values' })).toContainText('{{$capture.itemId}}');

  await page.getByRole('button', { name: 'Close request' }).click();
  await openOperation(page, '/shop/v1/items/{itemId}', 'GET');
  await authNone();
  await page.getByLabel(/^itemId/).first().fill('{{$capture.itemId}}');
  await page.locator('details.capture-panel > summary').click();
  await page.getByRole('button', { name: 'Show resolved values' }).click();
  await expect(page.getByRole('list', { name: 'Resolved values' })).toContainText('item-1');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await expect(page.locator('.response-body').first()).toContainText('Fixture widget');
  const last = workspace.rest.requests[workspace.rest.requests.length - 1] as { path: string };
  expect(last.path).toBe('/shop/v1/items/item-1');
});

test('an unknown dynamic value stops the send and says why', async () => {
  const { page } = launched;
  await openOperation(page, '/shop/v1/items', 'GET');
  await authNone();
  const required = page.getByPlaceholder('integer').first();
  if (await required.count()) await required.fill('1');
  await page.getByLabel('Additional headers').fill('X-Test: {{$nonsense}}');
  const before = workspace.rest.requests.length;
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.problem-list')).toContainText('not a known dynamic value');
  expect(workspace.rest.requests.length).toBe(before);
});
