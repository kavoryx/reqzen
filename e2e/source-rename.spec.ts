import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// A scan is listed under Sources as "Source scan: <projects>", which is long for a big folder and could not be
// changed. A source can now be renamed; the name is kept after a restart and when the same projects are scanned again.
const books = path.resolve(__dirname, '..', 'test', 'fixtures', 'graphql-spring-sample');
const launches: LaunchedApp[] = [];
test.afterEach(async () => { for (const l of launches.splice(0)) await l.close(); });

async function scanBooks(l: LaunchedApp) {
  await l.chooseFolder(books);
  await l.page.getByRole('button', { name: 'Home' }).first().click();
  await l.page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(l.page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible();
  await l.page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  const ask = l.page.getByRole('dialog').filter({ hasText: 'Save the detected GraphQL rules?' });
  await expect(ask).toBeVisible({ timeout: 15000 });
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await expect(l.page.locator('.operation-row').first()).toBeVisible();
}

test('a source can be renamed from the Sources list, and the name is kept after a restart and a rescan', async () => {
  const first = await launchApp({ size: { width: 1440, height: 1000 } });
  launches.push(first);
  const { page } = first;
  await scanBooks(first);
  const source = page.locator('.snapshot-source', { hasText: 'Source scan: books-service' });
  await expect(source).toHaveCount(1);
  await source.getByRole('button', { name: /^Rename Source scan: books-service$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename source' });
  await expect(dialog).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Source scan: books-service');
  // A blank name cannot be saved; a name that is too long is cut at 80 characters.
  await name.fill('   ');
  await expect(dialog.getByRole('button', { name: 'Save name' })).toBeDisabled();
  await name.fill('Reading list');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.snapshot-source', { hasText: 'Reading list' })).toHaveCount(1);
  await expect(page.locator('.snapshot-source', { hasText: 'Source scan: books-service' })).toHaveCount(0);
  await expect(page.locator('.topbar')).toContainText('Reading list');

  // Double-clicking the name opens the same dialog.
  await page.locator('.snapshot-source-main', { hasText: 'Reading list' }).dblclick();
  await expect(page.getByRole('dialog', { name: 'Rename source' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Rename source' })).toHaveCount(0);

  const userData = first.userData;
  await first.close({ preserveUserData: true });
  launches.pop();
  const second = await launchApp({ size: { width: 1440, height: 1000 }, userData });
  launches.push(second);
  await expect(second.page.locator('.snapshot-source', { hasText: 'Reading list' })).toHaveCount(1);
  await scanBooks(second);
  await expect(second.page.locator('.snapshot-source.active', { hasText: 'Reading list' })).toHaveCount(1);
  await expect(second.page.locator('.topbar')).toContainText('Reading list');
});
