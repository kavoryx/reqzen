import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1280, height: 800 } });
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

test('launch, open a catalog, send one request, see the response, open Settings and return Home', async () => {
  const { page } = launched;

  // Home is visible on a fresh profile.
  await expect(page.getByRole('button', { name: /Scan a local project/i }).first()).toBeVisible();

  // Open the snapshot made from the sample project; the catalog lists its operations.
  await openFixtureCatalog(launched, workspace);
  await expect(page.locator('.operation-row')).toHaveCount(8);

  // Send one request to the REST fixture. The loopback server is the only thing the app talks to.
  await openOperation(page, '/gateway/health');
  // The snapshot has one environment, so the app selects it ("Fixture") on its own.
  await expect.poll(() => page.getByRole('combobox', { name: 'Active environment' }).evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent)).toContain('Fixture');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.locator('input[type="password"]').first().fill('fake-e2e-token');
  await page.getByRole('button', { name: /^Send/ }).click();
  // The fixture server speaks plain HTTP, so the app asks for confirmation first (to be replaced by the per-environment
  // "trust plain HTTP" option in S14; update this step then).
  await page.getByRole('button', { name: 'Send over HTTP' }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  await expect(page.locator('.response-body').first()).toContainText('"status": "ok"');
  expect(workspace.rest.requests.length).toBe(1);

  // Settings opens and Home comes back.
  await page.getByRole('button', { name: 'Close request' }).click();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Home' }).first().click();
  // Home is back: it now offers to continue with the snapshot that was just used.
  await expect(page.getByText('Continue where you left off')).toBeVisible();
});

test('a request without an access token is blocked before it is sent', async () => {
  const { page } = launched;
  await openFixtureCatalog(launched, workspace);
  await openOperation(page, '/gateway/health');
  await page.getByRole('button', { name: /^Send/ }).click();
  // The safety check refuses the run, the button comes back, and nothing reaches the fixture server.
  await expect(page.getByText(/Enter the access token/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Send/ })).toBeEnabled();
  expect(workspace.rest.requests.length).toBe(0);
});
