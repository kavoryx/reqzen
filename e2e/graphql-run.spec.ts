import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S29: sending a GraphQL request, and how success, partial and failed results look.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
let server: http.Server;
let received: Array<{ method?: string; type?: string; body: { query?: string; variables?: unknown; operationName?: string } }> = [];

test.beforeEach(async () => {
  received = [];
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      received.push({ method: req.method, type: req.headers['content-type'], body });
      const query = String(body.query || '');
      res.setHeader('content-type', 'application/json');
      if (query.includes('searchItems')) { res.statusCode = 401; res.end(JSON.stringify({ errors: [{ message: 'Unauthorized' }] })); return; }
      if (query.includes('itemsByRegion')) {
        res.end(JSON.stringify({ data: { itemsByRegion: { content: [{ id: 'i-1' }] } }, errors: [{ message: 'Price is not available', path: ['itemsByRegion', 'content', 0, 'price'], extensions: { code: 'FORBIDDEN' } }] }));
        return;
      }
      res.end(JSON.stringify({ data: { orders: { content: [{ id: 'o-1' }] } } }));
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqlrun-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => {
  await launched.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

async function openField(field: string) {
  const { page } = launched;
  await page.locator('.catalog-command textarea').fill(field);
  await page.locator('.operation-row').filter({ hasText: field }).first().click();
  await expect(page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
}
const result = () => launched.page.getByTestId('graphql-result');
const badge = () => launched.page.getByTestId('graphql-result-badge');

test('a query is sent as one JSON POST and a clean response shows a Success badge and the data tree', async () => {
  await openField('orders');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(badge()).toHaveText('Success');
  await expect(result()).toContainText('o-1');
  expect(received).toHaveLength(1);
  expect(received[0].method).toBe('POST');
  expect(received[0].type).toMatch(/^application\/json/);
  expect(received[0].body.query).toContain('query Orders');
  expect(received[0].body.operationName).toBe('Orders');
});

test('a custom GraphQL request is restored from history with its variables', async () => {
  await openField('orders');
  const builder = launched.page.getByRole('region', { name: 'GraphQL request' });
  await builder.getByRole('button', { name: 'Edit document' }).click();
  await builder.getByLabel('GraphQL document').fill('query Orders($customerId: String) { orders(customerId: $customerId) { content { id } } }');
  await builder.getByLabel('Variables (JSON)').fill('{"customerId":"c1"}');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(badge()).toHaveText('Success');
  await launched.page.getByRole('button', { name: 'Close request' }).click();
  await openField('orders');
  await expect(builder.getByRole('textbox', { name: 'GraphQL document' })).toHaveValue(/query Orders\(\$customerId/);
  await expect(builder.getByLabel('Variables (JSON)')).toHaveValue(/"customerId":\s*"c1"/);
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect.poll(() => received.length).toBe(2);
  expect(received[1].body.variables).toMatchObject({ customerId: 'c1' });
});

test('errors next to data show a Partial badge with message, path and code', async () => {
  await openField('itemsByRegion');
  await launched.page.getByRole('region', { name: 'GraphQL request' }).getByLabel('region', { exact: true }).fill('eu');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(badge()).toHaveText('Partial');
  await expect(result()).toContainText('i-1');
  const errors = result().getByRole('list', { name: 'GraphQL errors' });
  await expect(errors).toContainText('Price is not available');
  await expect(errors).toContainText('itemsByRegion.content.0.price');
  await expect(errors).toContainText('FORBIDDEN');
});

test('an HTTP 401 shows a Failed badge with the server message', async () => {
  await openField('searchItems');
  await launched.page.getByRole('region', { name: 'GraphQL request' }).getByLabel('text', { exact: true }).fill('lamp');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(badge()).toHaveText('Failed');
  await expect(result().getByRole('list', { name: 'GraphQL errors' })).toContainText('Unauthorized');
});
