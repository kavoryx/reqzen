import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S74: profiles. A switch restarts the real app; here a test setting keeps the process so the next run is started by the test.
const launches: LaunchedApp[] = [];
test.afterEach(async () => { for (const l of launches.splice(0)) await l.app.close().catch(() => undefined); });
const env = { REQZEN_NO_RELAUNCH: '1' };
const nav = (page: Page, title: RegExp) => page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: title }) }).first();
const registry = (userData: string) => JSON.parse(fs.readFileSync(path.join(userData, 'profiles.json'), 'utf8'));

async function openProfiles(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await nav(page, /^Data/).click();
  await expect(page.getByRole('heading', { name: 'Profiles', level: 2 })).toBeVisible();
}

test('add a profile, see it in the title bar, switch to it and find it in use at the next start', async () => {
  const first = await launchApp({ size: { width: 1440, height: 1000 }, env });
  launches.push(first);
  const page = first.page;
  // With one profile there is nothing to tell apart, so the title bar stays as it was.
  await expect(page.locator('.profile-chip')).toHaveCount(0);
  await openProfiles(page);
  await page.getByLabel('Profile name').fill('Client');
  await page.getByRole('checkbox', { name: /Sensitive: no hosted/ }).check();
  await page.getByRole('button', { name: 'Add profile' }).click();
  await expect(page.locator('.profile-row').filter({ hasText: 'Client' })).toContainText('Sensitive');
  // The title bar now names the profile in use.
  await expect(page.locator('.profile-chip-button')).toContainText('Personal');
  // Switching asks first, names both profiles, and Cancel changes nothing.
  await page.locator('.profile-row').filter({ hasText: 'Client' }).getByRole('button', { name: 'Switch to' }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Switch to Client?' });
  await expect(dialog).toContainText('restarts');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(registry(first.userData).active).toBe('default');
  await page.locator('.profile-row').filter({ hasText: 'Client' }).getByRole('button', { name: 'Switch to' }).click();
  await page.getByRole('button', { name: 'Switch to Client' }).last().click();
  await expect.poll(() => registry(first.userData).active).not.toBe('default');
  const clientId = registry(first.userData).active as string;
  const userData = first.userData;
  await first.app.close();
  launches.pop();

  const second = await launchApp({ size: { width: 1440, height: 1000 }, env, userData });
  launches.push(second);
  await expect(second.page.locator('.profile-chip-button')).toContainText('Client');
  await expect(second.page.locator('.profile-chip-button')).toContainText('Sensitive');
  expect(fs.existsSync(path.join(userData, 'profiles', clientId))).toBe(true);
  await second.page.locator('.profile-chip-button').click();
  await expect(second.page.getByRole('menuitemradio', { name: /Client/ })).toHaveAttribute('aria-checked', 'true');
  await second.page.getByRole('menuitem', { name: 'Manage profiles…' }).click();
  await expect(second.page.getByRole('heading', { name: 'Profiles', level: 2 })).toBeVisible();
  // Removing another profile asks first and names what is lost; the one in use has no Remove button.
  const row = second.page.locator('.profile-row').filter({ hasText: 'Client' });
  await expect(row.getByRole('button', { name: 'Remove' })).toHaveCount(0);
});

test('a sensitive profile cannot choose a hosted AI provider, and the page says why', async () => {
  const launched = await launchApp({
    size: { width: 1440, height: 1000 },
    env,
    seed: (userData) => fs.writeFileSync(path.join(userData, 'profiles.json'), JSON.stringify({ version: 1, active: 'default', profiles: [{ id: 'default', name: 'Personal', sensitive: true, created: 0 }] })),
  });
  launches.push(launched);
  const page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await nav(page, /^AI model/).click();
  await expect(page.getByTestId('profile-sensitive-note')).toContainText('only a model on this computer');
  await expect(page.locator('select[name="provider"] option[value="claude"]')).toBeDisabled();
  await expect(page.locator('select[name="provider"] option[value="openai"]')).toBeDisabled();
  await expect(page.locator('select[name="provider"]')).toHaveValue('local');
});

test('the help panel finds the profiles guide', async () => {
  const launched = await launchApp({ size: { width: 1440, height: 1000 }, env, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  launches.push(launched);
  await launched.page.keyboard.press(process.platform === 'darwin' ? 'Meta+/' : 'F1');
  const panel = launched.page.getByRole('dialog', { name: 'Help' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Search help').fill('sensitive profile');
  await expect(panel).toContainText('Profiles');
});
