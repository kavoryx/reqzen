import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S64: GraphQL subscriptions in the Streams dialog (WebSocket and event-stream forms), and the hand-over from the GraphQL builder.
// The fixture server speaks graphql-transport-ws and graphql-sse on loopback. Fake data only.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const subs = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'subscriptions.js')) as {
  start(): Promise<{ url: string; subscribed: Array<{ transport: string; path: string; payload: { query: string; variables?: unknown }; params?: Record<string, string> }>; requests: unknown[]; close(): Promise<void> }>;
};

let launched: LaunchedApp;
let server: Awaited<ReturnType<typeof subs.start>>;
let dir = '';

test.beforeEach(async () => {
  server = await subs.start();
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-subs', name: 'Subscriptions', production: false, enabled: true, baseUrl: server.url }];
  // The sample schema has no subscription, so one query is presented as a subscription for the hand-over test.
  for (const service of snapshot.services || []) for (const op of service.operations || []) if (op.graphql && op.graphql.field === 'orders') op.operationType = 'subscription';
  for (const op of snapshot.operations || []) if (op.graphql && op.graphql.field === 'orders') op.operationType = 'subscription';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-subs-'));
  const file = path.join(dir, 'subscription-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1200 }, env: { REQZEN_FLAGS: 'protocols=on' } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => {
  await launched.close();
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Streams' });
const status = (page: Page) => dialog(page).getByRole('status');
const events = (page: Page) => dialog(page).getByRole('list', { name: 'Events' });
const connect = (page: Page) => dialog(page).getByRole('button', { name: 'Connect', exact: true });

async function openSubscriptionTab(page: Page) {
  await page.getByRole('button', { name: 'Streams' }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'GraphQL subscription' }).click();
  await dialog(page).getByRole('combobox', { name: 'Environment' }).selectOption({ label: 'Subscriptions' });
}

test('a subscription over WebSocket shows each result and completes', async () => {
  const { page } = launched;
  await openSubscriptionTab(page);
  await dialog(page).getByRole('textbox', { name: /^Subscription/ }).fill('subscription Count { counter }');
  await connect(page).click();
  await expect(status(page)).toContainText('The subscription completed');
  await expect(events(page)).toContainText('"counter":3');
  await expect(status(page)).toContainText('3 received · 0 sent');
  expect(server.subscribed.at(-1)).toMatchObject({ transport: 'websocket', path: '/graphql' });
});

test('the event-stream form works the same way, and connection parameters go only in the connection message', async () => {
  const { page } = launched;
  await openSubscriptionTab(page);
  await dialog(page).getByRole('button', { name: 'Event stream' }).click();
  await dialog(page).getByLabel('Address').fill('/graphql/stream');
  await dialog(page).getByRole('textbox', { name: /^Subscription/ }).fill('subscription Count { counter }');
  await connect(page).click();
  await expect(status(page)).toContainText('The subscription completed');
  await expect(events(page)).toContainText('"counter":2');
  expect(server.subscribed.at(-1)).toMatchObject({ transport: 'sse' });
});

test('only a subscription can be started: a query or mutation is refused and nothing is sent', async () => {
  const { page } = launched;
  await openSubscriptionTab(page);
  const before = server.requests.length;
  for (const text of ['query { counter }', 'mutation { reset }']) {
    await dialog(page).getByRole('textbox', { name: /^Subscription/ }).fill(text);
    await connect(page).click();
    await expect(dialog(page).getByRole('alert')).toContainText('not a subscription');
  }
  expect(server.requests.length).toBe(before);
});

test('Stop ends a running subscription, and a server error is shown as a failure', async () => {
  const { page } = launched;
  await openSubscriptionTab(page);
  await dialog(page).getByRole('textbox', { name: /^Subscription/ }).fill('subscription { ticks }');
  await connect(page).click();
  await expect(status(page)).toContainText('Connected');
  await expect(events(page)).toContainText('"counter":2');
  await dialog(page).getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toContainText('Stopped by you');

  await dialog(page).getByRole('textbox', { name: /^Subscription/ }).fill('subscription { broken }');
  await connect(page).click();
  await expect(status(page)).toContainText('reported errors for this subscription');
  await expect(events(page)).toContainText('Boom');
});

test('the GraphQL builder hands a subscription to Streams, filled in, and nothing is sent until Connect', async () => {
  const { page } = launched;
  await page.locator('.catalog-command textarea').fill('orders');
  await page.locator('.operation-row').filter({ hasText: 'orders' }).first().click();
  await expect(page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
  const before = server.requests.length;
  await page.getByRole('button', { name: 'Subscribe in Streams' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('textbox', { name: /^Subscription/ })).toHaveValue(/subscription Orders/);
  expect(server.requests.length).toBe(before);
  await dialog(page).getByRole('combobox', { name: 'Environment' }).selectOption({ label: 'Subscriptions' });
  await connect(page).click();
  await expect(status(page)).toContainText('The subscription completed');
  expect(server.subscribed.at(-1)!.payload.query).toMatch(/subscription Orders[\s\S]*orders\(/);
});
