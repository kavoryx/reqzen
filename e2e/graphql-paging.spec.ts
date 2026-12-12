import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S30: size warnings before sending, Next page, Fetch all (capped at 20 pages) and Cancel.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
let server: http.Server;
let totalRows = 45;
let hang = false;
let requests: Array<{ page: number }> = [];

test.beforeEach(async () => {
  totalRows = 45; hang = false; requests = [];
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (hang) return; // never answers: the test cancels
      const body = JSON.parse(raw || '{}');
      const page = Number(body.variables?.page ?? 0);
      const size = Number(body.variables?.size ?? 20);
      requests.push({ page });
      const rows = Array.from({ length: totalRows }, (_v, i) => ({ id: `o-${i}`, status: 'OPEN', total: i })).slice(page * size, page * size + size);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { orders: { content: rows, totalElements: totalRows, totalPages: Math.ceil(totalRows / size) } } }));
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqlpage-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  const { page } = launched;
  await page.locator('.catalog-command textarea').fill('orders');
  await page.locator('.operation-row').filter({ hasText: 'orders' }).first().click();
  await expect(page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
});
test.afterEach(async () => {
  await launched.close();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const builder = () => launched.page.getByRole('region', { name: 'GraphQL request' });
const result = () => launched.page.getByTestId('graphql-result');
const send = () => launched.page.getByRole('button', { name: /^Send/ });

test('a very deep query shows a warning before it is sent, and sending stays possible', async () => {
  await builder().getByRole('button', { name: 'Edit document' }).click();
  const deep = `{ ${'a { '.repeat(9)}id${' }'.repeat(9)} }`;
  await builder().getByLabel('GraphQL document').fill(deep);
  await expect(builder().getByTestId('graphql-guard')).toContainText('10 levels deep');
  await expect(send()).toBeEnabled();
  await builder().getByRole('button', { name: 'Reset to generated' }).click();
  await expect(builder().getByTestId('graphql-guard')).toHaveCount(0);
});

test('Next page asks for the following page and shows it', async () => {
  await send().click();
  await expect(result()).toContainText('o-19');
  await expect(builder().getByRole('button', { name: 'Next page' })).toBeEnabled();
  await builder().getByRole('button', { name: 'Next page' }).click();
  await expect(result()).toContainText('o-39');
  await expect(builder().getByLabel('Variables (JSON)')).toHaveValue(/"page": 1/);
  expect(requests.map((r) => r.page)).toEqual([0, 1]);
});

test('Fetch all stitches every page into one result', async () => {
  await builder().getByRole('button', { name: /Fetch all/ }).click();
  await expect(launched.page.getByTestId('graphql-paging-summary')).toContainText('Fetched 3 pages');
  await expect(result()).toContainText('o-44');
  expect(requests.map((r) => r.page)).toEqual([0, 1, 2]);
});

test('Fetch all stops at 20 pages when the server has more', async () => {
  totalRows = 1000;
  await builder().getByRole('button', { name: /Fetch all/ }).click();
  await expect(launched.page.getByTestId('graphql-paging-summary')).toContainText('Fetched 20 pages');
  await expect(launched.page.getByTestId('graphql-paging-summary')).toContainText('20-page limit');
  expect(requests).toHaveLength(20);
});

test('Cancel stops a request the server never answers', async () => {
  hang = true;
  await send().click();
  const cancel = launched.page.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(launched.page.locator('.toast')).toContainText('Request cancelled.');
  await expect(cancel).toHaveCount(0);
  await expect(send()).toBeEnabled();
});
