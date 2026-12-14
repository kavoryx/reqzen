import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S66: Basic, API key and AWS Signature V4 are added to the final request and masked everywhere. Fake values only.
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

type Seen = { path: string; query: string; headers: Record<string, string> };
const lastItems = () => {
  const all = workspace.rest.requests.filter((r) => (r as Seen).path === '/shop/v1/items') as Seen[];
  return all[all.length - 1];
};

async function choose(page: Page, kind: string) {
  await openOperation(page, '/shop/v1/items', 'GET');
  // The list operation has one required integer query parameter; without it Send stops before anything else happens.
  const required = page.getByPlaceholder('integer').first();
  if (await required.count()) await required.fill('1');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption(kind);
  return auth;
}

async function send(page: Page) {
  await page.getByRole('button', { name: /^Send/ }).click();
  // The fixture server is plain http, so the app asks before sending a credential over it.
  await page.getByRole('dialog', { name: 'Send this request over HTTP?' }).getByRole('button', { name: 'Send over HTTP' }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
}

test('Basic adds one Authorization header, and the password is not kept in the cURL preview', async () => {
  const { page } = launched;
  const auth = await choose(page, 'basic');
  await expect(auth.getByRole('list', { name: 'Still needed' })).toContainText('user name');
  await auth.getByLabel('User name').fill('fixture-user');
  await auth.getByLabel('Password').fill('FAKE-PASSWORD-1');
  await send(page);
  expect(lastItems().headers.authorization).toBe(`Basic ${Buffer.from('fixture-user:FAKE-PASSWORD-1').toString('base64')}`);
  await expect(page.locator('body')).not.toContainText('FAKE-PASSWORD-1');
});

test('an API key can go in a header or in the address, and is not shown again', async () => {
  const { page } = launched;
  const auth = await choose(page, 'apikey');
  await auth.getByRole('textbox', { name: /^Name/ }).fill('X-API-Key');
  await auth.getByRole('textbox', { name: /^Key/ }).fill('FAKE-API-KEY-1');
  await send(page);
  expect(lastItems().headers['x-api-key']).toBe('FAKE-API-KEY-1');
  await auth.getByLabel('Put the key in').selectOption('query');
  await auth.getByRole('textbox', { name: /^Name/ }).fill('api_key');
  await send(page);
  expect(lastItems().query).toContain('api_key=FAKE-API-KEY-1');
  await expect(page.locator('body')).not.toContainText('FAKE-API-KEY-1');
});

test('AWS Signature V4 signs the final request, with the date, scope and signed headers', async () => {
  const { page } = launched;
  const auth = await choose(page, 'sigv4');
  await auth.getByLabel('Access key ID').fill('FAKEACCESSKEYID01');
  await auth.getByLabel('Secret access key').fill('FAKE-SECRET-ACCESS-KEY-1');
  await auth.getByLabel('Region').fill('us-east-1');
  await auth.getByLabel('Service').fill('execute-api');
  await send(page);
  const headers = lastItems().headers;
  expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
  expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=FAKEACCESSKEYID01\/\d{8}\/us-east-1\/execute-api\/aws4_request, SignedHeaders=[a-z0-9;-]*host[a-z0-9;-]*, Signature=[0-9a-f]{64}$/);
  await expect(page.locator('body')).not.toContainText('FAKE-SECRET-ACCESS-KEY-1');
});

test('a missing value stops the send and says what is needed', async () => {
  const { page } = launched;
  const before = workspace.rest.requests.length;
  const auth = await choose(page, 'sigv4');
  await auth.getByLabel('Access key ID').fill('FAKEACCESSKEYID01');
  await expect(auth.getByRole('list', { name: 'Still needed' })).toContainText(/secret/i);
  await page.getByRole('button', { name: /^Send/ }).click();
  const confirm = page.getByRole('dialog', { name: 'Send this request over HTTP?' });
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.getByRole('button', { name: 'Send over HTTP' }).click();
  await page.waitForTimeout(1000);
  expect(workspace.rest.requests.length).toBe(before);
});
