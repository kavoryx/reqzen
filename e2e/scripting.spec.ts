import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S59: request scripts are off unless the flag is on, ask once before running, run in a sandbox, and report their checks.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => { workspace = await makeWorkspace(); });
test.afterEach(async () => { await launched.close(); await workspace.stop(); });

async function start(env?: Record<string, string>) {
  launched = await launchApp({ size: { width: 1440, height: 1100 }, ...(env ? { env } : {}) });
  await openFixtureCatalog(launched, workspace);
  await openOperation(launched.page, '/shop/v1/items', 'GET');
  const auth = launched.page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
  const required = launched.page.getByPlaceholder('integer').first();
  if (await required.count()) await required.fill('1');
}

test('scripts ask once before they run, then check the response and set a variable', async () => {
  await start();
  const { page } = launched;
  await page.locator('details.script-panel > summary').click();
  await page.getByLabel('Script after the response').fill('assert(response.status === 200, "status is 200");\nvariables.set("firstId", JSON.parse(response.body).items[0].id);');
  await page.getByRole('button', { name: 'Save scripts' }).click();
  await page.getByLabel('Run these scripts').click();
  const dialog = page.getByRole('dialog', { name: 'Run these scripts?' });
  await expect(dialog).toContainText('assert(response.status === 200');
  await dialog.getByRole('button', { name: 'Turn scripts on' }).click();
  await expect(page.getByLabel('Run these scripts')).toBeChecked();
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await expect(page.locator('.script-report')).toContainText('1 of 1 check passed.');
  await expect(page.getByRole('list', { name: 'After the response checks' })).toContainText('Passed: status is 200');
  await page.locator('details.capture-panel > summary').click();
  await expect(page.getByRole('list', { name: 'Captured values' })).toContainText('{{$capture.firstId}}');
});

test('a script that tries to reach the system fails safely and the response is still shown', async () => {
  await start();
  const { page } = launched;
  await page.locator('details.script-panel > summary').click();
  await page.getByLabel('Script after the response').fill('this.constructor.constructor("return process")();');
  await page.getByRole('button', { name: 'Save scripts' }).click();
  await page.getByLabel('Run these scripts').click();
  await page.getByRole('dialog', { name: 'Run these scripts?' }).getByRole('button', { name: 'Turn scripts on' }).click();
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await expect(page.locator('.script-report')).toContainText('The script failed');
});

test('with the scripting flag off there is no scripts panel', async () => {
  await start({ REQZEN_FLAGS: 'scripting=off' });
  await expect(launched.page.locator('.script-panel')).toHaveCount(0);
});
