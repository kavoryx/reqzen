import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog } from './helpers/journey';
import fs from 'node:fs';
import path from 'node:path';

// S63: gRPC in the Streams dialog, behind the `protocols` flag. A fixture gRPC server runs on loopback. Fake data only.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace({ grpc: true });
  launched = await launchApp({ size: { width: 1440, height: 1200 }, env: { REQZEN_FLAGS: 'protocols=on' } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Streams' });
const status = (page: Page) => dialog(page).getByRole('status');
const events = (page: Page) => dialog(page).getByRole('list', { name: 'Events' });
const connect = (page: Page) => dialog(page).getByRole('button', { name: 'Connect', exact: true });

async function openGrpc(page: Page, env = 'Shop service') {
  await page.getByRole('button', { name: 'Streams' }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'gRPC' }).click();
  await dialog(page).getByRole('combobox', { name: 'Environment' }).selectOption({ label: env });
}
const pickMethod = (page: Page, name: string) => dialog(page).getByRole('combobox', { name: 'Method' }).selectOption(name);
const protoText = fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'grpc', 'shop.proto'), 'utf8');

async function loadFromText(page: Page) {
  await dialog(page).getByLabel('Proto text').fill(protoText);
  await dialog(page).getByRole('button', { name: 'Load pasted text' }).click();
  await expect(dialog(page).getByRole('combobox', { name: 'Method' })).toBeVisible();
}

test('a .proto pasted in is loaded, a starting message is filled in, and a unary call finishes with OK', async () => {
  const { page } = launched;
  await openGrpc(page);
  await loadFromText(page);
  await expect(dialog(page)).toContainText('7 methods in 1 service');
  await pickMethod(page, 'GetItem');
  await expect(dialog(page).getByLabel('Request message')).toHaveValue(/"id": ""/);
  await dialog(page).getByLabel('Request message').fill('{"id":"item-1"}');
  await connect(page).click();
  await expect(status(page)).toContainText('Finished with OK');
  await expect(events(page)).toContainText('Fixture widget');
  expect(workspace.grpc!.requests.at(-1)!.path).toBe('/demo.v1.Shop/GetItem');
});

test('server reflection finds the same schema without a .proto file', async () => {
  const { page } = launched;
  await openGrpc(page);
  await dialog(page).getByRole('button', { name: 'Discover with server reflection' }).click();
  await expect(dialog(page)).toContainText('from server reflection');
  await expect(dialog(page).getByRole('combobox', { name: 'Service' })).toHaveValue('demo.v1.Shop');
});

test('a server-streaming call shows each response, and Stop ends a slow call', async () => {
  const { page } = launched;
  await openGrpc(page);
  await loadFromText(page);
  await pickMethod(page, 'ListItems');
  await connect(page).click();
  await expect(status(page)).toContainText('Finished with OK');
  await expect(events(page)).toContainText('Fixture gadget');

  await pickMethod(page, 'SlowCall');
  await dialog(page).getByLabel('Deadline (seconds)').fill('20');
  await connect(page).click();
  await expect(status(page)).toContainText('Connected');
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toContainText('Stopped by you');
});

test('a client-streaming call takes more messages and finishes when told', async () => {
  const { page } = launched;
  await openGrpc(page);
  await loadFromText(page);
  await pickMethod(page, 'PutItems');
  await expect(dialog(page)).toContainText('Treated as a write');
  await dialog(page).getByLabel('Request message').fill('{"name":"one"}');
  await connect(page).click();
  await expect(status(page)).toContainText('Connected');
  await dialog(page).getByRole('textbox', { name: /^Message/ }).fill('{"name":"two"}');
  await dialog(page).getByRole('button', { name: 'Send message' }).click();
  await dialog(page).getByRole('button', { name: 'Finish sending' }).click();
  await expect(status(page)).toContainText('Finished with OK');
  await expect(events(page)).toContainText('one,two');
});

test('a write call to a protected environment asks for its name first and sends nothing before', async () => {
  const { page } = launched;
  await openGrpc(page, 'Shop protected (protected)');
  await loadFromText(page);
  await pickMethod(page, 'DeleteItem');
  await dialog(page).getByLabel('Request message').fill('{"id":"item-2"}');
  const before = workspace.grpc!.requests.length;
  await connect(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Type the environment name exactly');
  expect(workspace.grpc!.requests.length).toBe(before);
  await dialog(page).getByLabel('Environment name').fill('Shop protected');
  await connect(page).click();
  await expect(status(page)).toContainText('Finished with OK');
  expect(workspace.grpc!.requests.at(-1)!.path).toBe('/demo.v1.Shop/DeleteItem');
});

test('invalid JSON and a missing schema are explained and nothing is sent', async () => {
  const { page } = launched;
  await openGrpc(page);
  await connect(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Load a .proto file');
  await loadFromText(page);
  await dialog(page).getByLabel('Request message').fill('{oops');
  await connect(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('not valid JSON');
  expect(workspace.grpc!.requests.length).toBe(0);
});
