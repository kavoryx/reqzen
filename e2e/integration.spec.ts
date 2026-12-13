import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S54: a folder handed to Reqzen by the system is only offered, never scanned without asking; the notification switch persists.
let launched: LaunchedApp | undefined;
test.afterEach(async () => { await launched?.close(); launched = undefined; });

const seedDone = (userData: string) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true }));

test('a folder passed on the command line asks "Scan this folder?" and Cancel scans nothing', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-open-'));
  const project = path.join(folder, 'shop-service-e2e');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'README.md'), '# shop\n');
  launched = await launchApp({ args: [project], seed: seedDone });
  const page = launched.page;
  const ask = page.getByRole('dialog', { name: 'Scan this folder?' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('shop-service-e2e');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: /Local scan/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  fs.rmSync(folder, { recursive: true, force: true });
});

test('a path that is not a folder is ignored', async () => {
  const file = path.join(os.tmpdir(), `reqzen-open-${Date.now()}.txt`);
  fs.writeFileSync(file, 'x');
  launched = await launchApp({ args: [file, '--no-such-flag-ignored'], seed: seedDone });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(launched.page.getByRole('dialog', { name: 'Scan this folder?' })).toHaveCount(0);
  fs.rmSync(file, { force: true });
});

test('the notification switch is on by default and the choice is saved', async () => {
  launched = await launchApp({ seed: seedDone });
  const page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const box = page.getByRole('checkbox', { name: /Notify me when work finishes/ });
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  const file = path.join(launched.userData, 'preferences.json');
  await expect.poll(() => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).notifyWhenDone : undefined)).toBe(false);
});
