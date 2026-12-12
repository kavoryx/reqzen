import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog } from './helpers/journey';

// S62: WebSocket and Server-Sent Events behind the `protocols` flag. Fake data only; the fixture server runs on loopback.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace({ streams: true });
  launched = await launchApp({ size: { width: 1440, height: 1100 }, env: { REQZEN_FLAGS: 'protocols=on' } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Streams' });
const status = (page: Page) => dialog(page).getByRole('status');
const message = (page: Page) => dialog(page).getByRole('textbox', { name: /^Message/ });
const connect = (page: Page) => dialog(page).getByRole('button', { name: 'Connect', exact: true });
const events = (page: Page) => dialog(page).getByRole('list', { name: 'Events' });

async function openStreams(page: Page, { protocol = 'WebSocket', env = 'Streams', address }: { protocol?: string; env?: string; address: string }) {
  await page.getByRole('button', { name: 'Streams' }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: protocol }).click();
  await dialog(page).getByRole('combobox', { name: 'Environment' }).selectOption({ label: env });
  await dialog(page).getByLabel('Address').fill(address);
}

test('a WebSocket connects, sends and receives, Stop closes it, and the log exports', async () => {
  const { page } = launched;
  await openStreams(page, { address: '/ws/echo' });
  await connect(page).click();
  await expect(status(page)).toContainText('Connected');
  await message(page).fill('hello e2e');
  await dialog(page).getByRole('button', { name: 'Send message' }).click();
  await expect(events(page)).toContainText('hello e2e');
  await expect(status(page)).toContainText('1 received · 1 sent');
  expect(workspace.stream!.received.some((m) => m.path === '/ws/echo' && m.text === 'hello e2e')).toBe(true);

  const file = path.join(os.tmpdir(), `reqzen-stream-${Date.now()}.log`);
  await launched.app.evaluate(({ dialog: native }, f) => { native.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof native.showSaveDialog; }, file);
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toContainText('Stopped by you');
  await dialog(page).getByRole('button', { name: 'Export as text' }).click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toContain('hello e2e');
  fs.rmSync(file, { force: true });
  await expect(dialog(page).getByRole('button', { name: 'Send message' })).toBeDisabled();
});

test('an event stream shows named events and ends cleanly', async () => {
  const { page } = launched;
  await openStreams(page, { protocol: 'Server-Sent Events', address: '/sse/events' });
  await connect(page).click();
  await expect(events(page)).toContainText('one');
  await expect(events(page)).toContainText('two');
  await expect(status(page)).toContainText('Closed');
  await expect(message(page)).toHaveCount(0);
  expect(workspace.stream!.requests.some((r) => r.path === '/sse/events' && r.headers.accept === 'text/event-stream')).toBe(true);
});

test('a refused connection is explained and nothing stays open', async () => {
  const { page } = launched;
  await openStreams(page, { address: '/ws/reject' });
  await connect(page).click();
  await expect(status(page)).toContainText('HTTP 403');
  await expect(status(page)).toContainText('Closed');
});

test('a message to a protected environment needs its name typed, and nothing is sent before that', async () => {
  const { page } = launched;
  await openStreams(page, { env: 'Protected (protected)', address: '/ws/echo' });
  await connect(page).click();
  await expect(status(page)).toContainText('Connected');
  await message(page).fill('careful');
  await dialog(page).getByRole('button', { name: 'Send message' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Type the environment name exactly to confirm: Protected');
  expect(workspace.stream!.received.some((m) => m.text === 'careful')).toBe(false);
  await dialog(page).getByLabel('Environment name').fill('Protected');
  await dialog(page).getByRole('button', { name: 'Send message' }).click();
  await expect(events(page)).toContainText('careful');
  expect(workspace.stream!.received.some((m) => m.text === 'careful')).toBe(true);
});

test('credentials over plain HTTP ask first, and an address outside the environment is refused', async () => {
  const { page } = launched;
  await openStreams(page, { address: '/ws/hello' });
  await dialog(page).getByLabel('Headers').fill('Authorization: Bearer FAKE-STREAM-TOKEN');
  await connect(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('unencrypted HTTP');
  expect(workspace.stream!.requests.some((r) => r.path === '/ws/hello')).toBe(false);
  await dialog(page).getByRole('button', { name: 'Connect over HTTP anyway' }).click();
  await expect(events(page)).toContainText('hello from the server');
  expect(workspace.stream!.requests.find((r) => r.path === '/ws/hello')!.headers.authorization).toBe('Bearer FAKE-STREAM-TOKEN');
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toContainText('Closed');

  await dialog(page).getByLabel('Headers').fill('');
  await dialog(page).getByLabel('Address').fill('ws://127.0.0.1:9/elsewhere');
  await connect(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('must use the selected environment origin');
});

test('without the flag there is no Streams button', async () => {
  await launched.close();
  launched = await launchApp({ size: { width: 1440, height: 1100 }, env: { REQZEN_FLAGS: 'protocols=off' } });
  await openFixtureCatalog(launched, workspace);
  await expect(launched.page.getByRole('button', { name: 'Streams' })).toHaveCount(0);
});
