import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// The real flow that was never tested before: Scan local project → choose a folder → the project is listed → scan → the
// catalog shows GraphQL operations. (graphql-catalog.spec.ts builds its snapshot in Node and opens it, which skipped the
// project finder, and that is where a GraphQL-only Spring Boot service was dropped.)
const books = path.resolve(__dirname, '..', 'test', 'fixtures', 'graphql-spring-sample');
let launched: LaunchedApp;
test.afterEach(async () => { await launched.close(); });

async function openScanDialog(l: LaunchedApp) {
  await l.chooseFolder(books);
  await l.page.getByRole('button', { name: 'Scan local project' }).first().click();
  await expect(l.page.getByRole('dialog', { name: 'Choose projects to scan' }).or(l.page.getByText('Choose projects to scan'))).toBeVisible();
}

test('a GraphQL-only Spring Boot project is listed and scanned, and the catalog shows its operations', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await openScanDialog(launched);
  const row = page.locator('.project-select-row', { hasText: 'books-service' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('GraphQL');
  await expect(row).toContainText('3 APIs');
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  // The scan says which rules it used (nothing was chosen, so the ones that fit the project).
  await expect(page.getByText(/Rules used: REST: .*GraphQL: Spring for GraphQL/)).toBeVisible();
  // The project was fitted automatically; the app offers to keep those rules.
  const ask = page.getByRole('dialog').filter({ hasText: 'Save the detected GraphQL rules?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(page.locator('.operation-row')).toHaveCount(3);
  await expect(page.locator('.operation-row', { hasText: 'addBook' })).toHaveCount(1);
});

test('saving the suggested rules makes Settings show them, also after the app is restarted', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  let { page } = launched;
  await openScanDialog(launched);
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  const ask = page.getByRole('dialog').filter({ hasText: 'Save the detected GraphQL rules?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Save as my GraphQL rules' }).click();
  await expect(page.getByText(/GraphQL rules saved: GraphQL · Spring for GraphQL/)).toBeVisible();

  const userData = launched.userData;
  await launched.app.close();
  launched = await launchApp({ size: { width: 1440, height: 1000 }, userData });
  page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: /^Scan rules$/ }) }).click();
  await expect(page.getByRole('radio', { name: /GraphQL · Spring/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('status', { name: 'Scan rules in use' })).toContainText('Spring for GraphQL');
  await expect(page.locator('textarea.code-editor')).toHaveValue(/Spring for GraphQL/);
});

test('rules the user chose are kept; a better fit is offered, and Keep my rules leaves them alone', async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-rules-'));
  launched = await launchApp({
    size: { width: 1440, height: 1000 },
    userData: profile,
    seed: (dir) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const scanRules = require(path.resolve(__dirname, '..', 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(r: unknown): { value: unknown } };
      fs.writeFileSync(path.join(dir, 'graphql-rules.json'), JSON.stringify(scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value));
    },
  });
  const { page } = launched;
  await openScanDialog(launched);
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  await expect(page.getByText(/Rules used: .*GraphQL: Spring Boot GraphQL \(Netflix DGS\)/)).toBeVisible();
  const ask = page.getByRole('dialog').filter({ hasText: 'Use different GraphQL rules?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Keep my rules' }).click();
  await expect(ask).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: /^Scan rules$/ }) }).click();
  await expect(page.getByRole('status', { name: 'Scan rules in use' })).toContainText('Netflix DGS');
  fs.rmSync(profile, { recursive: true, force: true });
});

test('Load rules and scan again replaces the chosen rules and scans with the new ones', async () => {
  launched = await launchApp({
    size: { width: 1440, height: 1000 },
    seed: (dir) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const scanRules = require(path.resolve(__dirname, '..', 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(r: unknown): { value: unknown } };
      fs.writeFileSync(path.join(dir, 'graphql-rules.json'), JSON.stringify(scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value));
    },
  });
  const { page } = launched;
  await openScanDialog(launched);
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  const ask = page.getByRole('dialog').filter({ hasText: 'Use different GraphQL rules?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Load rules and scan again' }).click();
  await expect(page.getByText(/Rules used: .*GraphQL: Spring for GraphQL/)).toBeVisible();
  await expect(page.getByRole('dialog').filter({ hasText: 'Use different GraphQL rules?' })).toHaveCount(0);
});
