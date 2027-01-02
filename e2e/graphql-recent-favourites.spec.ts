import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// Every GraphQL operation of a service is POST on the same address. Recent APIs and Favorites must still tell them apart
// by their own name (type and field), and opening one must show only its own last response.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
let server: http.Server;

test.beforeEach(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      // Each field answers with its own marker, so a wrong response shown for a field is visible.
      const query = String(JSON.parse(raw || '{}').query || '');
      const field = (query.match(/\{\s*(\w+)/) || [])[1] || 'unknown';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { [field]: { marker: `answer-from-${field}` } } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: `http://127.0.0.1:${port}` }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqlrecent-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => {
  await launched.close();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const recentRows = () => launched.page.locator('.sidebar-recent-group .sidebar-favourite-row');
const favouriteRows = () => launched.page.locator('.sidebar-group:not(.sidebar-recent-group) .sidebar-favourite-row');

// The request builder is a sheet over the catalog and the sidebar, so it is closed before the catalog or sidebar is used.
async function closeBuilder() {
  const close = launched.page.getByRole('button', { name: 'Close request' });
  if (await close.isVisible()) await close.click();
  await expect(close).toHaveCount(0);
}

async function openField(field: string) {
  const { page } = launched;
  await closeBuilder();
  await page.locator('.catalog-command textarea').fill(field);
  await page.locator('.operation-row').filter({ has: page.locator('code').filter({ hasText: new RegExp(`^${field}$`) }) }).first().click();
  await expect(page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
}

async function runField(field: string) {
  await openField(field);
  const missing = launched.page.getByRole('group', { name: 'Arguments' }).locator('[aria-invalid="true"]');
  for (let index = (await missing.count()) - 1; index >= 0; index -= 1) await missing.nth(index).fill('1');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(launched.page.getByTestId('graphql-result')).toContainText(`answer-from-${field}`);
}

test('running three GraphQL APIs lists three recent APIs, each under its own name', async () => {
  await runField('orders');
  await runField('customers');
  await runField('customer');
  await expect(recentRows()).toHaveCount(3);
  await expect(recentRows().nth(0)).toContainText('query customer');
  await expect(recentRows().nth(1)).toContainText('query customers');
  await expect(recentRows().nth(2)).toContainText('query orders');
  // Running one again moves it to the top; it does not add a fourth row.
  await runField('orders');
  await expect(recentRows()).toHaveCount(3);
  await expect(recentRows().first()).toContainText('query orders');
});

test('opening a recent API shows only its own response', async () => {
  await runField('orders');
  await runField('customers');
  await closeBuilder();
  await recentRows().filter({ hasText: 'query orders' }).locator('.sidebar-favourite').click();
  await expect(launched.page.getByTestId('graphql-result')).toContainText('answer-from-orders');
  await expect(launched.page.getByTestId('graphql-result')).not.toContainText('answer-from-customers');
  await closeBuilder();
  await recentRows().filter({ hasText: 'query customers' }).locator('.sidebar-favourite').click();
  await expect(launched.page.getByTestId('graphql-result')).toContainText('answer-from-customers');
  await expect(launched.page.getByTestId('graphql-result')).not.toContainText('answer-from-orders');
});

test('favouriting one GraphQL API marks only that API, and unfavouriting removes only it', async () => {
  const { page } = launched;
  await openField('orders');
  await page.locator('.request-favourite-button').click();
  await expect(page.locator('.request-favourite-button.selected')).toBeVisible();
  await expect(favouriteRows()).toHaveCount(1);
  await expect(favouriteRows().first()).toContainText('query orders');
  // Another field on the same address is not a favourite.
  await openField('customers');
  await expect(page.locator('.request-favourite-button.selected')).toHaveCount(0);
  await page.locator('.request-favourite-button').click();
  await expect(favouriteRows()).toHaveCount(2);
  // Back on orders it is still marked; removing customers leaves orders.
  await openField('orders');
  await expect(page.locator('.request-favourite-button.selected')).toBeVisible();
  await closeBuilder();
  await favouriteRows().filter({ hasText: 'query customers' }).locator('.sidebar-favourite-remove').click();
  await expect(favouriteRows()).toHaveCount(1);
  await expect(favouriteRows().first()).toContainText('query orders');
});

test('Recent APIs and Favorites keep their own names after the app is restarted', async () => {
  const { page } = launched;
  await runField('orders');
  await runField('customers');
  await openField('orders');
  await page.locator('.request-favourite-button').click();
  await expect(favouriteRows()).toHaveCount(1);
  const userData = launched.userData;
  const file = path.join(dir, 'graphql-snapshot.json');
  await launched.app.close();
  launched = await launchApp({ size: { width: 1440, height: 1000 }, userData });
  await launched.chooseFile(file);
  const openSnapshot = launched.page.getByRole('button', { name: /Open a snapshot/i });
  await expect(openSnapshot.or(launched.page.locator('.operation-row').first())).toBeVisible();
  if (await openSnapshot.isVisible()) await openSnapshot.click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await expect(recentRows()).toHaveCount(2);
  await expect(favouriteRows()).toHaveCount(1);
  await expect(favouriteRows().first()).toContainText('query orders');
  // The one-time fresh start does not run again: what was saved before the restart is still there.
  await openField('customers');
  await expect(launched.page.locator('.request-favourite-button.selected')).toHaveCount(0);
});
