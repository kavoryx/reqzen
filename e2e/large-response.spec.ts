import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { openOperation } from './helpers/journey';

// S69: a response over 2 MB is shown as its first and last part, with Save to file and Open externally.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const large = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'large.js')) as { start(): Promise<{ url: string; close(): Promise<void> }> };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };

let launched: LaunchedApp;
let server: Awaited<ReturnType<typeof large.start>>;
let dir = '';

test.beforeEach(async () => {
  server = await large.start();
  const built = localScan.buildFromFolders([{ folder: path.join(repoRoot, 'test', 'fixtures', 'scan-sample'), service: 'sample', label: 'sample' }], {});
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: server.url }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-large-'));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => {
  await launched.close();
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a 3 MB response shows a notice, its first and last part, and the two actions', async () => {
  const { page } = launched;
  await openOperation(page, '/shop/v1/items');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
  // The sample scan gives this operation one required number; any value will do for the fixture server.
  await page.getByPlaceholder('integer').first().fill('1');
  await page.getByRole('button', { name: /^Send/ }).click();
  const notice = page.locator('.large-response');
  await expect(notice).toContainText('Large response (3.0 MB)');
  await expect(notice).toContainText('first and last 1.0 MB');
  await expect(notice.getByRole('button', { name: 'Save to file' })).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Open externally' })).toBeVisible();
  const shown = await page.locator('.response-body').innerText();
  expect(shown).toContain('not shown');
  expect(shown.length).toBeGreaterThan(2 * 1024 * 1024 - 100);
  expect(shown.length).toBeLessThan(2 * 1024 * 1024 + 1000);
});
