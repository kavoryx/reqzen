import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// The request builder's address must follow the environment that was picked, and Copy cURL must work whether or not the request
// failed (or was ever sent), so a failing call can be reproduced in a terminal.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };

let launched: LaunchedApp;
let dir = '';
test.beforeEach(async () => {
  const built = localScan.buildFromFolders([{ folder: path.join(repoRoot, 'test', 'fixtures', 'scan-sample', 'shop-service'), service: 'shop-service', label: 'sample' }], {});
  const snapshot = JSON.parse(built.text);
  // Nothing listens on port 9, so a send fails at once; that is the failing request.
  snapshot.environments = [
    { environmentId: 'env-dev', name: 'Dev', production: false, enabled: true, baseUrl: 'http://127.0.0.1:9' },
    { environmentId: 'env-qa', name: 'QA', production: false, enabled: true, baseUrl: 'http://localhost:9' },
  ];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-env-'));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await launched.page.locator('.operation-row').filter({ hasText: '/shop/v1/items' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Request builder' })).toBeVisible();
  await launched.app.evaluate(({ clipboard }) => { clipboard.writeText('before'); });
});
test.afterEach(async () => { await launched.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const urlBar = () => launched.page.locator('.request-url-row code');
const clipboard = () => launched.app.evaluate(({ clipboard: c }) => c.readText());
const pickEnvironment = (name: string) => launched.page.locator('.request-panel').getByLabel('Environment').selectOption({ label: name });

test('changing the environment changes the address in the request builder, and it stays changed', async () => {
  await pickEnvironment('Dev');
  await expect(urlBar()).toContainText('127.0.0.1:9');
  await pickEnvironment('QA');
  await expect(urlBar()).toContainText('localhost:9');
  // A restore from History that finishes late must not put the old environment back.
  await launched.page.waitForTimeout(1500);
  await expect(urlBar()).toContainText('localhost:9');
  await expect(urlBar()).not.toContainText('127.0.0.1');
  await pickEnvironment('Dev');
  await expect(urlBar()).toContainText('127.0.0.1:9');
});

test('Copy cURL works before anything is sent, and the command uses the chosen environment', async () => {
  await pickEnvironment('QA');
  await launched.page.getByRole('button', { name: 'Copy cURL' }).click();
  await expect.poll(clipboard).not.toBe('before');
  const copied = await clipboard();
  expect(copied).toMatch(/^curl -X GET 'http:\/\/localhost:9\/shop\/v1\/items/);
});

test('Copy cURL still works after the request has failed', async () => {
  const { page } = launched;
  await pickEnvironment('Dev');
  await page.getByRole('button', { name: /^Send\b/ }).click();
  // Nothing answers on port 9: wait until the send has ended (failed) and the button is back.
  await expect(page.getByRole('button', { name: /^Sending/ })).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByRole('button', { name: /^Send\b/ })).toBeEnabled({ timeout: 30000 });
  await page.getByRole('button', { name: 'Copy cURL' }).click();
  await expect.poll(clipboard).not.toBe('before');
  expect(await clipboard()).toMatch(/^curl -X GET 'http:\/\/127\.0\.0\.1:9\/shop\/v1\/items/);
  await expect(page.getByRole('button', { name: /^Copied$/ })).toBeVisible();
});
