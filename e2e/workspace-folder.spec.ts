import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S67: the workspace is saved as plain files, secrets are left out, and a folder is looked at before anything is imported.
let launched: LaunchedApp;
const folders: string[] = [];
const tmp = (prefix: string) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); folders.push(dir); return dir; };
const nav = (page: LaunchedApp['page'], title: RegExp) => page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: title }) }).first();
const seedDone = (userData: string) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true }));
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1100 }, seed: seedDone }); });
test.afterEach(async () => { await launched.close(); for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

test('save to a folder writes plain files without secrets, and saving again changes nothing', async () => {
  const { page } = launched;
  await page.evaluate(async () => {
    const bridge = (window as unknown as { desktop?: Record<string, (...a: unknown[]) => Promise<unknown>> }).desktop;
    if (!bridge) throw new Error('bridge missing');
    await bridge.saveEnvironment({ name: 'Lab', baseUrl: 'http://lab.example.test:8080', production: false, enabled: true });
    await bridge.saveVariable({ name: 'apiToken', value: 'FAKE-token-value-1234567890', byEnvironment: {} });
  });
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await nav(page, /^Data/).click();
  const out = tmp('reqzen-ws-e2e-');
  await launched.chooseFolder(out);
  await page.getByRole('button', { name: 'Save workspace to a folder…' }).click();
  await expect(page.locator('p[role="status"]').filter({ hasText: /written|Nothing changed/ })).toBeVisible();
  expect(fs.existsSync(path.join(out, 'workspace.json'))).toBe(true);
  expect(walk(out).map((f) => fs.readFileSync(f, 'utf8')).join('\n')).not.toContain('FAKE-token-value-1234567890');
  await page.getByRole('button', { name: 'Save workspace to a folder…' }).click();
  await expect(page.locator('p[role="status"]')).toContainText('Nothing changed in the folder.');
});

test('looking at a folder changes nothing until Import, and a folder that is not a workspace is explained', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await nav(page, /^Data/).click();
  const empty = tmp('reqzen-ws-empty-');
  await launched.chooseFolder(empty);
  await page.getByRole('button', { name: 'Look at a folder…' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  const full = tmp('reqzen-ws-full-');
  await launched.chooseFolder(full);
  await page.getByRole('button', { name: 'Save workspace to a folder…' }).click();
  await expect(page.locator('p[role="status"]')).toBeVisible();
  await page.getByRole('button', { name: 'Look at a folder…' }).click();
  const group = page.getByRole('group', { name: 'Folder contents' });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: 'Cancel' }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByText('No rescan since Reqzen started.')).toBeVisible();
});
