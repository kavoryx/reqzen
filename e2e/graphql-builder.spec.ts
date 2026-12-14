import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S27: the GraphQL builder derives an arguments form, a field tree, variables and a document from the scanned schema.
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
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: 'http://127.0.0.1:9' }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqlb-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => { await launched.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function openField(field: string) {
  const { page } = launched;
  await page.locator('.catalog-command textarea').fill(field);
  await page.locator('.operation-row').filter({ hasText: field }).first().click();
  await expect(page.getByRole('heading', { name: 'Request builder' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
}
const builder = () => launched.page.getByRole('region', { name: 'GraphQL request' });
const documentText = () => builder().getByLabel('GraphQL document');

test('arguments, fields, variables and the document stay in sync', async () => {
  const { page } = launched;
  await openField('orders');
  await builder().getByLabel('customerId', { exact: true }).fill('c1');
  await expect(documentText()).toContainText('query Orders($customerId: String');
  await expect(documentText()).toContainText('orders(customerId: $customerId');
  await expect(builder().getByLabel('Variables (JSON)')).toHaveValue(/"customerId": "c1"/);
  await builder().getByLabel('status', { exact: true }).selectOption('OPEN');
  await expect(builder().getByLabel('Variables (JSON)')).toHaveValue(/"status": "OPEN"/);
  await expect(builder().getByLabel('customerId', { exact: true })).toHaveValue('c1');
  await expect(builder().getByRole('button', { name: 'Edit document' })).toBeVisible();
  // Editing the variables updates the form.
  await builder().getByLabel('Variables (JSON)').fill('{"customerId":"c2","page":3}');
  await expect(builder().getByLabel('customerId', { exact: true })).toHaveValue('c2');
  await expect(builder().getByLabel('page', { exact: true })).toHaveValue('3');
  void page;
});

test('default selection opens the page wrapper and leaves permission-gated fields unchecked, with a lock chip', async () => {
  await openField('orders');
  await expect(documentText()).toContainText('content {');
  await expect(documentText()).not.toContainText('customer');
  const customer = builder().getByRole('tree', { name: 'Fields to return' }).locator('label', { hasText: 'customer' }).first();
  await expect(customer.locator('.permission-chip')).toContainText('customer:read');
  await customer.getByRole('checkbox').check();
  await expect(documentText()).toContainText('customer {');
  await expect(builder()).toContainText('Requires customer:read');
});

test('required arguments and an empty selection block sending, with the reason listed', async () => {
  const { page } = launched;
  await openField('itemsByRegion');
  const send = page.getByRole('button', { name: /^Send/ });
  await expect(send).toBeDisabled();
  await expect(builder().getByRole('alert', { name: 'Fix before sending' })).toContainText('region: This argument is required.');
  await builder().getByLabel('region', { exact: true }).fill('eu');
  await expect(builder().getByRole('alert', { name: 'Fix before sending' })).toHaveCount(0);
  await expect(send).toBeEnabled();
  for (const box of await builder().getByRole('tree', { name: 'Fields to return' }).getByRole('checkbox').all()) await box.uncheck();
  await expect(builder().getByRole('alert', { name: 'Fix before sending' })).toContainText('Choose at least one field');
  await expect(send).toBeDisabled();
});

test('typed validation and input types: whole numbers, enums, and the Sort rows', async () => {
  await openField('searchItems');
  await builder().getByLabel('text', { exact: true }).fill('lamp');
  await expect(documentText()).toContainText('searchItems(text: $text');
  await builder().getByRole('button', { name: /Add sort/i }).click();
  await builder().getByLabel('field', { exact: true }).fill('name');
  await builder().getByLabel('direction', { exact: true }).selectOption('DESC');
  await expect(builder().getByLabel('Variables (JSON)')).toHaveValue(/"direction": "DESC"/);
  await expect(builder().getByLabel('text', { exact: true })).toHaveValue('lamp');
  await expect(builder().getByRole('button', { name: 'Edit document' })).toBeVisible();
});

test('a number field rejects text with a clear message', async () => {
  await openField('orders');
  await builder().getByLabel('page', { exact: true }).fill('abc');
  await expect(builder().getByRole('alert', { name: 'Fix before sending' })).toContainText('Enter a whole number.');
});

test('editing the document switches to a custom document that is not overwritten; reset restores the generated one', async () => {
  await openField('orders');
  await builder().getByRole('button', { name: 'Edit document' }).click();
  await expect(builder()).toContainText('Custom document');
  await documentText().fill('query Custom { orders { content { id } } }');
  await builder().getByLabel('customerId', { exact: true }).fill('zzz');
  await expect(documentText()).toHaveValue('query Custom { orders { content { id } } }');
  await builder().getByRole('button', { name: 'Reset to generated' }).click();
  await expect(documentText()).toContainText('query Orders(');
});
