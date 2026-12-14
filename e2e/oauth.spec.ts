import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S65: add an OAuth sign-in, get a token from the local test authorisation server, and use it. The browser step is
// replaced by a plain request (REQZEN_OAUTH_TEST_BROWSER) because the test profile has no browser to open.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const authz = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'authz.js')) as { start(): Promise<{ url: string; control: { approveDevice(): void }; requests: Array<{ path: string }>; close(): Promise<void> }> };

let launched: LaunchedApp;
let workspace: Workspace;
let server: Awaited<ReturnType<typeof authz.start>>;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  server = await authz.start();
  launched = await launchApp({ size: { width: 1440, height: 1200 }, env: { REQZEN_OAUTH_TEST_BROWSER: '1' } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
  await server.close();
});

async function addSignIn(flow: 'code' | 'device') {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /^Token types/ }).click();
  await page.getByRole('button', { name: 'Add OAuth sign-in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add OAuth sign-in' });
  await dialog.getByLabel(/^Name/).fill('Fixture sign-in');
  if (flow === 'device') {
    await dialog.getByLabel('How to sign in').selectOption('device');
    await dialog.getByLabel(/^Device address/).fill(`${server.url}/device`);
  } else {
    await dialog.getByLabel(/^Authorise address/).fill(`${server.url}/authorize`);
    await expect(dialog.locator('[data-oauth-redirect]')).toContainText('http://127.0.0.1/callback');
  }
  await dialog.getByLabel(/^Token address/).fill(`${server.url}/token`);
  await dialog.getByLabel(/^Client ID/).fill('fixture-client');
  await dialog.getByRole('button', { name: 'Save sign-in' }).click();
  await expect(page.locator('.token-card')).toContainText('Fixture sign-in');
}

async function openTokenPopover() {
  const { page } = launched;
  await page.locator('.context-bar .token-chip').click();
  const popover = page.getByRole('dialog', { name: 'Access token' });
  await expect(popover).toBeVisible();
  await popover.getByLabel('Token type').selectOption({ label: 'Fixture sign-in' });
  return popover;
}

test('browser sign-in: the redirect address is explained, a token is obtained and used in a request', async () => {
  const { page } = launched;
  await addSignIn('code');
  await expect(page.locator('.token-card')).toContainText('Browser sign-in');
  const popover = await openTokenPopover();
  await popover.getByRole('button', { name: 'Generate token' }).click();
  await expect(popover).toContainText('Token ready for Fixture');
  await expect(page.locator('.context-bar .token-chip')).toContainText(/Ready/);
  expect(server.requests.some((r) => r.path === '/token')).toBe(true);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Catalog' }).first().click();
  await openOperation(page, '/shop/v1/items', 'GET');
  const required = page.getByPlaceholder('integer').first();
  if (await required.count()) await required.fill('1');
  await page.getByRole('button', { name: /^Send/ }).click();
  // The fixture server is plain http, so the app asks before sending a credential over it.
  await page.getByRole('dialog', { name: 'Send this request over HTTP?' }).getByRole('button', { name: 'Send over HTTP' }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  const last = workspace.rest.requests[workspace.rest.requests.length - 1] as { headers: Record<string, string> };
  expect(last.headers.authorization).toMatch(/^Bearer AT-/);
});

test('device code: the code and address are shown while waiting, and the dialog closes when it is approved', async () => {
  const { page } = launched;
  await addSignIn('device');
  const popover = await openTokenPopover();
  await popover.getByRole('button', { name: 'Generate token' }).click();
  const prompt = page.getByRole('dialog', { name: 'Signing in' });
  await expect(prompt).toContainText('ABCD-1234');
  await expect(prompt).toContainText('/device/verify');
  server.control.approveDevice();
  await expect(prompt).toHaveCount(0);
  await expect(popover).toContainText('Token ready for Fixture');
});

test('cancelling a sign-in that is waiting closes the prompt and says so', async () => {
  const { page } = launched;
  await addSignIn('device');
  const popover = await openTokenPopover();
  await popover.getByRole('button', { name: 'Generate token' }).click();
  const prompt = page.getByRole('dialog', { name: 'Signing in' });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Cancel sign-in' }).click();
  await expect(prompt).toHaveCount(0);
  // Clicking inside the prompt closes the popover, so the outcome is announced as a notification.
  await expect(page.getByRole('alert')).toContainText(/cancelled/i);
});

test('the saved sign-in never shows its client secret again, and editing without typing it keeps it', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: /^Token types/ }).click();
  await page.getByRole('button', { name: 'Add OAuth sign-in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add OAuth sign-in' });
  await dialog.getByLabel(/^Name/).fill('Fixture sign-in');
  await dialog.getByLabel('How to sign in').selectOption('client_credentials');
  await dialog.getByLabel(/^Token address/).fill(`${server.url}/token`);
  await dialog.getByLabel(/^Client ID/).fill('fixture-client');
  await dialog.getByLabel(/^Client secret/).fill('FAKE-CLIENT-SECRET');
  await dialog.getByRole('button', { name: 'Save sign-in' }).click();
  await expect(page.locator('.token-card')).toContainText('Client credentials');
  await expect(page.locator('body')).not.toContainText('FAKE-CLIENT-SECRET');
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const edit = page.getByRole('dialog', { name: 'Edit OAuth sign-in' });
  await expect(edit.getByLabel(/^Client secret/)).toHaveValue('');
  await expect(edit).toContainText('A secret is saved');
  await edit.getByRole('button', { name: 'Save sign-in' }).click();
  await expect(page.locator('.token-card')).toContainText('Fixture sign-in');
  const popover = await openTokenPopover();
  await popover.getByRole('button', { name: 'Generate token' }).click();
  await expect(popover).toContainText('Token ready for Fixture');
});
