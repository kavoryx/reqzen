import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S31: Fetch schema is explicit, compares the live server with the scan, and explains a server that has introspection off.
// Also the stage check: the synthetic project scans, builds, invokes against a local mock and classifies the result.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { makeIntrospection } = require(path.join(repoRoot, 'test', 'helpers', 'introspectionFixture.js')) as { makeIntrospection(schema: unknown, operations: unknown[], mutate?: (types: Record<string, { fields?: Array<{ name: string }>; values?: string[] }>) => void): unknown };

let launched: LaunchedApp;
let dir = '';
let server: http.Server;
let mode: 'same' | 'changed' | 'disabled' = 'same';
let introspectionRequests = 0;
let snapshot: { services: Array<{ graphqlSchema: unknown }>; operations: Array<{ protocol?: string; operationType?: string; graphql?: unknown }> };

test.beforeEach(async () => {
  mode = 'same'; introspectionRequests = 0;
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  snapshot = JSON.parse(built.text);
  const operations = snapshot.operations.filter((o) => o.protocol === 'graphql').map((o) => ({ operationType: o.operationType, graphql: o.graphql }));
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      res.setHeader('content-type', 'application/json');
      if (String(body.query).includes('IntrospectionQuery')) {
        introspectionRequests += 1;
        if (mode === 'disabled') { res.end(JSON.stringify({ errors: [{ message: 'GraphQL introspection is not allowed by Apollo Server, but the query contained __schema or __type.' }] })); return; }
        res.end(JSON.stringify(makeIntrospection(snapshot.services[0].graphqlSchema, operations, mode === 'changed' ? (types) => {
          types.Query.fields = (types.Query.fields || []).filter((f) => f.name !== 'order');
          (types.OrderStatus.values as string[]).splice((types.OrderStatus.values as string[]).indexOf('SHIPPED'), 1);
        } : undefined)));
        return;
      }
      res.end(JSON.stringify({ data: { orders: { content: [{ id: 'o-1' }] } } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  (snapshot as unknown as { environments: unknown[] }).environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: `http://127.0.0.1:${port}` }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqlschema-'));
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

const panel = () => launched.page.getByTestId('graphql-schema-panel');
const fetchSchema = () => panel().getByRole('button', { name: 'Fetch schema' });
// The panel starts collapsed so it does not crowd the builder.
async function openPanel() {
  if ((await panel().getAttribute('open')) === null) await panel().locator('summary').click();
  await expect(fetchSchema()).toBeVisible();
}

test('nothing is sent until Fetch schema is pressed; a matching server shows no drift', async () => {
  await expect(panel().getByRole('button', { name: 'Fetch schema' })).toBeHidden();
  await openPanel();
  await expect(panel()).toContainText('only when you press the button');
  expect(introspectionRequests).toBe(0);
  await fetchSchema().click();
  await expect(panel()).toContainText('No differences.');
  await expect(panel()).toContainText('Fetched');
  expect(introspectionRequests).toBe(1);
});

test('a server that changed shows breaking and non-breaking differences, and the next fetch reports changes since the last', async () => {
  await openPanel();
  await fetchSchema().click();
  await expect(panel()).toContainText('No differences.');
  mode = 'changed';
  await fetchSchema().click();
  const scanned = panel().getByRole('list', { name: 'Scanned source against the live server' });
  await expect(scanned).toContainText('Field Query.order was removed');
  await expect(scanned).toContainText('Enum value OrderStatus.SHIPPED was removed');
  await expect(scanned.locator('.gql-drift-breaking').first()).toContainText('Breaking');
  const since = panel().getByRole('list', { name: 'Changes since the last fetch' });
  await expect(since).toContainText('Query.order');
});

test('a server with introspection off gets a plain explanation and one request only', async () => {
  mode = 'disabled';
  await openPanel();
  await fetchSchema().click();
  await expect(panel().getByRole('alert')).toContainText('Introspection is disabled here; use scanned source or import SDL.');
  expect(introspectionRequests).toBe(1);
});

test('stage check: the scanned project builds a request, the mock answers, and the result is classified', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.getByTestId('graphql-result-badge')).toHaveText('Success');
  await expect(page.getByTestId('graphql-result')).toContainText('o-1');
});
