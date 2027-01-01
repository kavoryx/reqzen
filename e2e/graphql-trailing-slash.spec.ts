import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// A GraphQL server that answers only one form of its path (/graphql/ or /graphql). Reqzen must reach it either way,
// tell the user which address answered, and not send a second request once the working form is known.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
let server: http.Server;
let servedPath = '/api/graphql/';
let seen: string[] = [];

test.beforeEach(async () => {
  servedPath = '/api/graphql/'; seen = [];
  server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url !== servedPath) { res.statusCode = 404; res.end('{"error":"not found"}'); return; }
      res.end(JSON.stringify({ data: { orders: { content: [{ id: 'o-1', status: 'OPEN', total: 1 }], totalElements: 1, totalPages: 1 } } }));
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-slash-'));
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

const result = () => launched.page.getByTestId('graphql-result');
const send = () => launched.page.getByRole('button', { name: /^Send/ });

test('a server that only answers /graphql/ is reached, the user is told, and the next send needs one request', async () => {
  await send().click();
  await expect(result()).toContainText('o-1');
  await expect(launched.page.getByText(/answered 404 for the address as written/)).toBeVisible();
  expect(seen).toEqual(['POST /api/graphql', 'POST /api/graphql/']);
  seen = [];
  await send().click();
  await expect(result()).toContainText('o-1');
  expect(seen).toEqual(['POST /api/graphql/']);
});

test('a server that answers /graphql normally is sent one request and shows no note', async () => {
  servedPath = '/api/graphql';
  await send().click();
  await expect(result()).toContainText('o-1');
  await expect(launched.page.getByText(/answered 404 for the address as written/)).toHaveCount(0);
  expect(seen).toEqual(['POST /api/graphql']);
});
