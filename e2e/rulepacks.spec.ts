import { test, expect } from '@playwright/test';
import * as path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S47: a third-party rule pack is reviewed, installed, tested with its own fixtures, loaded into the scan rules, and uninstalled.
const PACK = path.join(__dirname, '..', 'lib', 'rulePacks', 'examples', 'micronaut-java.json');
let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1280, height: 900 }, env: { REQZEN_FLAGS: 'rulepacks=on' } });
});
test.afterEach(async () => { await launched.close(); });

// The page's button name starts with its icon, so the match is not anchored.
const packsNav = (page: LaunchedApp['page']) => page.getByRole('button', { name: /Rule packs/ });
async function openPacks(): Promise<void> {
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await packsNav(launched.page).click();
}
const review = () => launched.page.getByRole('article', { name: 'Review pack' });

test('review, install, run the pack\'s own tests, load it into the scan rules, and uninstall', async () => {
  const page = launched.page;
  await openPacks();
  await expect(page.getByText('No packs installed yet.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(PACK);
  await expect(review()).toContainText('Micronaut (Java)');
  await expect(review()).toContainText('Unsigned');
  const install = review().getByRole('button', { name: 'Install pack' });
  await expect(install).toBeDisabled();
  await review().getByLabel(/I trust this author/).check();
  await install.click();
  const pack = page.getByRole('article', { name: 'Micronaut (Java)' });
  await expect(pack).toBeVisible();
  await expect(pack).toContainText('installed without verification');
  await pack.getByRole('button', { name: 'Run its tests' }).click();
  await expect(pack.getByRole('status', { name: 'Test results' })).toContainText('All 2 tests passed.');
  await pack.getByRole('button', { name: 'Load into scan rules' }).click();
  await expect(page.getByRole('heading', { name: 'Scan rules' })).toBeVisible();
  await expect(page.locator('.toast').filter({ hasText: 'Micronaut (Java) loaded' })).toBeVisible();
  await packsNav(page).click();
  await pack.getByRole('button', { name: 'Uninstall' }).click();
  await page.getByRole('dialog', { name: 'Uninstall this rule pack?' }).getByRole('button', { name: 'Uninstall pack' }).click();
  await expect(page.getByText('No packs installed yet.')).toBeVisible();
});

test('a file that is not a rule pack is explained and cannot be installed', async () => {
  const page = launched.page;
  await openPacks();
  await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"manifest":{"id":"x"},"rules":[]}') });
  await expect(review()).toContainText('This is not a usable pack');
  await expect(review().getByRole('button', { name: 'Install pack' })).toBeDisabled();
});

test('without the flag there is no Rule packs page', async () => {
  const plain = await launchApp({ size: { width: 1280, height: 900 } });
  try {
    await plain.page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(plain.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(packsNav(plain.page)).toHaveCount(0);
  } finally { await plain.close(); }
});
