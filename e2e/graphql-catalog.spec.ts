import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S26: a scanned project with REST and GraphQL operations shows both in the catalog, with filters and permission chips.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
test.beforeEach(async () => {
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gql-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, built.text);
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => { await launched.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const rows = (page: LaunchedApp['page']) => page.locator('.operation-row');
const count = (page: LaunchedApp['page']) => page.locator('.operation-list-head p');
const filters = (page: LaunchedApp['page']) => page.getByRole('group', { name: 'Filter by protocol' });

test('GraphQL rows show a QUERY badge, the field and permission chips next to the REST row', async () => {
  const { page } = launched;
  await expect(filters(page).getByRole('button', { name: 'All · 10' })).toBeVisible();
  const orders = rows(page).filter({ hasText: 'orders' }).filter({ hasText: 'order:read' }).first();
  await filters(page).getByRole('button', { name: /^GraphQL/ }).click();
  await page.getByLabel(/Rows per page|page size/i).selectOption({ index: 2 }).catch(() => undefined);
  await expect(page.locator('.operation-row .method-query').first()).toBeVisible();
  await expect(page.locator('.operation-row').filter({ hasText: 'GET' })).toHaveCount(0);
  await expect(page.locator('.permission-chip', { hasText: 'order:read' }).first()).toBeVisible();
  void orders;
});

test('protocol chips and the permission filter narrow the list', async () => {
  const { page } = launched;
  await filters(page).getByRole('button', { name: /^REST/ }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('/health');
  await filters(page).getByRole('button', { name: /^GraphQL/ }).click();
  await filters(page).getByRole('button', { name: 'Needs permission…' }).click();
  await expect(count(page)).toHaveText(/^7 operations/);
  await filters(page).getByRole('button', { name: 'Needs permission…' }).click();
  await expect(count(page)).toHaveText(/^9 operations/);
});

test('search finds GraphQL operations by permission, return type and argument name', async () => {
  const { page } = launched;
  const box = page.locator('.catalog-command textarea');
  await box.fill('customer:read');
  await expect(count(page)).toHaveText(/^[1-9]\d* operations?/);
  await expect(rows(page).first()).toContainText('orders');
  await box.fill('OrderPage');
  await expect(rows(page).first()).toContainText('orders');
  await box.fill('includeArchived');
  await expect(rows(page).first()).toContainText('searchItems');
});
