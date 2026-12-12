import { expect, type Page } from '@playwright/test';
import type { LaunchedApp } from './launchApp';
import type { Workspace } from './workspace';

/** Home → open the fixture snapshot → the catalog lists operations. */
export async function openFixtureCatalog(launched: LaunchedApp, workspace: Workspace): Promise<void> {
  const { page } = launched;
  await expect(page.getByRole('button', { name: /Open a snapshot/i })).toBeVisible();
  await launched.chooseFile(workspace.snapshotFile);
  await page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(page.getByRole('region', { name: 'API operations' }).or(page.locator('[aria-label="API operations"]'))).toBeVisible();
  await expect(page.locator('.operation-row').first()).toBeVisible();
}

/** Opens one catalog row by its path text, for example "/shop/v1/items". */
export async function openOperation(page: Page, path: string, method = 'GET'): Promise<void> {
  const row = page.locator('.operation-row', { hasText: path }).filter({ hasText: method }).first();
  await row.click();
  await expect(page.getByRole('heading', { name: 'Request builder' })).toBeVisible();
}
