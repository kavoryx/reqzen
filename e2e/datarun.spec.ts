import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S60: run one request for every row of a CSV, with the row's values in the address; per-row results; stop on failure; cancel.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1440, height: 1200 } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

async function openItemRequest() {
  const { page } = launched;
  await openOperation(page, '/shop/v1/items/{itemId}', 'GET');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
  await page.getByLabel(/^itemId/).first().fill('{{$capture.itemId}}');
  await page.locator('details.datarun-panel > summary').click();
}
const paths = () => workspace.rest.requests.map((r) => (r as { path: string }).path).filter((p) => p.startsWith('/shop/v1/items/'));

test('a CSV run sends one request per row, shows each result, and stops at the first failure', async () => {
  const { page } = launched;
  await openItemRequest();
  await page.locator('details.datarun-panel textarea').fill('itemId\nitem-1\nitem-2\nitem-9\nitem-1\n');
  await page.getByRole('button', { name: 'Check data' }).click();
  await expect(page.getByLabel('Data preview')).toContainText('4 rows ready');
  await page.getByRole('button', { name: 'Run 4 rows' }).click();
  const results = page.getByRole('table', { name: 'Row results' });
  await expect(results).toContainText('item-9');
  await expect(page.locator('.datarun-results')).toContainText('Stopped at row 3');
  expect(paths()).toEqual(['/shop/v1/items/item-1', '/shop/v1/items/item-2', '/shop/v1/items/item-9']);
  await expect(results.locator('tr.row-ok')).toHaveCount(2);
  await expect(results.locator('tr.row-failed')).toHaveCount(1);
});

test('with stop-on-failure off every row runs, and data with a bad column name is explained', async () => {
  const { page } = launched;
  await openItemRequest();
  await page.locator('details.datarun-panel textarea').fill('1bad\nx\n');
  await page.getByRole('button', { name: 'Check data' }).click();
  await expect(page.locator('details.datarun-panel [role=alert]')).toContainText('not a usable column name');
  await expect(page.locator('details.datarun-panel .primary-button')).toBeDisabled();
  await page.locator('details.datarun-panel textarea').fill('itemId\nitem-1\nitem-9\nitem-2\n');
  await page.getByRole('button', { name: 'Check data' }).click();
  await page.getByLabel('Stop at the first row that fails').uncheck();
  await page.getByRole('button', { name: 'Run 3 rows' }).click();
  await expect(page.locator('.datarun-results')).toContainText('Finished: 2 passed, 1 failed out of 3');
  expect(paths()).toEqual(['/shop/v1/items/item-1', '/shop/v1/items/item-9', '/shop/v1/items/item-2']);
});
