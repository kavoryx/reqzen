import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// Many open requests: GraphQL tabs are named by type and field, a tab can be dragged or moved with the keyboard, the
// "All tabs" list jumps to, filters and closes tabs, and closing tabs with unsent edits asks first.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

const FIELDS = ['orders', 'order', 'customers', 'customer', 'searchItems', 'itemsByRegion', 'itemsByCategory', 'auditExport', 'dynamicReport'];

let launched: LaunchedApp;
let dir = '';

test.beforeEach(async () => {
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: 'http://127.0.0.1:9' }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-tabs-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1100, height: 900 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => { await launched.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const page = () => launched.page;
const tabTitles = () => page().locator('.tab-bar .tab-item .tab-title').allTextContents();
const allButton = () => page().locator('.tab-all-button');
const menu = () => page().getByRole('dialog', { name: 'All open tabs' });

async function closeBuilder() {
  const close = page().getByRole('button', { name: 'Close request' });
  if (await close.isVisible()) await close.click();
  await expect(close).toHaveCount(0);
}
async function openField(field: string) {
  await closeBuilder();
  await page().locator('.catalog-command textarea').fill(field);
  await page().locator('.operation-row').filter({ has: page().locator('code').filter({ hasText: new RegExp(`^${field}$`) }) }).first().click();
  await expect(page().getByRole('region', { name: 'GraphQL request' })).toBeVisible();
}
async function openMany(fields: string[]) {
  for (const field of fields) await openField(field);
}

test('tabs for GraphQL APIs are named by type and field, and one API is one tab', async () => {
  await openMany(['orders', 'customers']);
  await openField('orders');
  await expect(page().getByRole('tab')).toHaveCount(2);
  expect(await tabTitles()).toEqual(['query orders', 'query customers']);
});

test('All tabs shows from seven tabs on; it lists every tab, filters, jumps and closes one', async () => {
  await openMany(FIELDS.slice(0, 6));
  await expect(allButton()).toHaveCount(0);
  await openMany(FIELDS.slice(6, 7));
  await expect(allButton()).toBeVisible();
  await expect(allButton()).toContainText('7');
  await openMany(FIELDS.slice(7));
  await expect(allButton()).toContainText('9');
  await expect(page().getByRole('img', { name: 'Unsent edits' })).toHaveCount(0);

  await allButton().click();
  await expect(menu()).toBeVisible();
  await expect(menu().locator('.tab-all-row')).toHaveCount(9);
  await expect(menu()).toContainText('9 open');
  await expect(menu()).not.toContainText('with unsent edits');
  // More than eight tabs: a filter box appears.
  await menu().getByRole('searchbox', { name: 'Filter open tabs' }).fill('customer');
  await expect(menu().locator('.tab-all-row')).toHaveCount(2);
  await menu().getByRole('searchbox', { name: 'Filter open tabs' }).fill('nothing-like-this');
  await expect(menu()).toContainText('No tab matches');
  await menu().getByRole('searchbox', { name: 'Filter open tabs' }).fill('');

  // Jump to a tab that is far away in the strip.
  await menu().locator('.tab-all-row', { hasText: 'query orders' }).first().click();
  await expect(menu()).toHaveCount(0);
  await expect(page().getByRole('tab', { selected: true })).toContainText('query orders');

  // Close one tab from the list; the list stays open.
  await allButton().click();
  await menu().getByRole('button', { name: 'Close tab query dynamicReport' }).click();
  await expect(menu().locator('.tab-all-row')).toHaveCount(8);
  await expect(allButton()).toContainText('8');
  await page().keyboard.press('Escape');
  await expect(menu()).toHaveCount(0);
});

test('a tab can be dragged to a new place and moved with Alt and the arrow keys', async () => {
  await openMany(FIELDS.slice(0, 4));
  expect(await tabTitles()).toEqual(['query orders', 'query order', 'query customers', 'query customer']);
  const first = (await page().locator('.tab-item').nth(0).boundingBox())!;
  const third = (await page().locator('.tab-item').nth(2).boundingBox())!;
  await page().mouse.move(first.x + first.width / 2 - 10, first.y + first.height / 2);
  await page().mouse.down();
  await page().mouse.move(first.x + first.width / 2 + 30, first.y + first.height / 2, { steps: 5 });
  await page().mouse.move(third.x + third.width * 0.8, third.y + third.height / 2, { steps: 12 });
  await page().mouse.up();
  expect(await tabTitles()).toEqual(['query order', 'query customers', 'query orders', 'query customer']);
  // The drag did not also switch to the tab that was dragged.
  await expect(page().getByRole('tab', { selected: true })).toContainText('query customer');

  // Keyboard: Alt + Left moves the focused tab one place to the left.
  await page().getByRole('tab', { name: /query orders/ }).focus();
  await page().keyboard.press('Alt+ArrowLeft');
  expect(await tabTitles()).toEqual(['query order', 'query orders', 'query customers', 'query customer']);
});

test('Close others and Close all keep the unsent edits safe: they ask first, and can close only the tabs without edits', async () => {
  await openMany(FIELDS.slice(0, 7));
  // Give one tab an unsent edit.
  await page().getByRole('tab', { name: /query customers/ }).click();
  await page().getByRole('region', { name: 'GraphQL request' }).getByRole('button', { name: 'Edit document' }).click();
  await page().getByLabel('GraphQL document').fill('query Edited { customers { id } }');
  await expect(page().getByRole('img', { name: 'Unsent edits' })).toHaveCount(1);

  await allButton().click();
  await menu().getByRole('button', { name: 'Close all' }).click();
  const ask = page().getByRole('dialog').filter({ hasText: /1 of 7 tabs? has edits you have not sent|1 of 7 tabs have edits/ });
  await expect(ask).toBeVisible();
  // Choose to keep the tab with edits.
  await ask.getByRole('button', { name: 'Close only tabs without edits' }).click();
  await expect(page().getByRole('tab')).toHaveCount(0);
  await expect(page().getByLabel('GraphQL document')).toHaveValue('query Edited { customers { id } }');

  // Open three more, then Close all anyway.
  await openMany(['orders', 'order', 'customer', 'searchItems', 'itemsByRegion', 'itemsByCategory']);
  await allButton().click();
  await menu().getByRole('button', { name: 'Close all' }).click();
  const again = page().getByRole('dialog').filter({ hasText: /have edits you have not sent|has edits you have not sent/ });
  await again.getByRole('button', { name: 'Close all anyway' }).click();
  await expect(page().getByRole('tab')).toHaveCount(0);
  await expect(page().getByRole('region', { name: 'GraphQL request' })).toHaveCount(0);
});

test('the open tabs limit is set in Settings and a new tab replaces the oldest one at the limit', async () => {
  await page().getByRole('button', { name: 'Settings' }).first().click();
  await page().getByRole('button', { name: /API contracts/ }).first().click();
  const limit = page().locator('[data-setting-id="contracts.max-open-tabs"] input');
  await expect(limit).toHaveValue('20');
  await limit.fill('3');
  await expect(limit).toHaveValue('3');
  await page().getByRole('button', { name: 'Catalog' }).first().click();
  await openMany(['orders', 'order', 'customers', 'customer']);
  expect(await tabTitles()).toEqual(['query order', 'query customers', 'query customer']);
});
