import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S69: the real app on a 10,000-operation workspace. Budgets come from design doc 14 section 5; these limits are looser
// than the unit benchmarks because they include rendering and the window itself. The timings are printed so they can be recorded.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const gen = require(path.join(repoRoot, 'bench', 'generate.js')) as { generateSnapshot(count: number): unknown };

let launched: LaunchedApp;
let dir = '';
let snapshotFile = '';

test.beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-perf-'));
  snapshotFile = path.join(dir, 'snapshot-10000.json');
  fs.writeFileSync(snapshotFile, JSON.stringify(gen.generateSnapshot(10000)));
});
test.afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });
test.afterEach(async () => { await launched?.close(); });

test('the app starts, opens 10,000 operations and keeps typing in the search responsive', async () => {
  const started = Date.now();
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await expect(page.getByRole('button', { name: /Open a snapshot/i })).toBeVisible();
  const coldStart = Date.now() - started;

  await launched.chooseFile(snapshotFile);
  const opening = Date.now();
  await page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(page.locator('.operation-row').first()).toBeVisible({ timeout: 30000 });
  const catalogReady = Date.now() - opening;

  await page.getByRole('button', { name: /^All services/ }).click();
  await expect(page.locator('.operation-list-head p')).toContainText('10000 operations');
  const search = page.locator('.catalog-command textarea');
  const headerSearch = page.getByRole('textbox', { name: 'Search APIs', exact: true });
  const typed: number[] = [];
  let query = '';
  for (const letter of 'order') {
    const t = Date.now();
    query += letter;
    await search.pressSequentially(letter);
    await expect(headerSearch).toHaveValue(query);
    typed.push(Date.now() - t);
  }
  const rows = await page.locator('.operation-row').count();
  const heapMb = await page.evaluate(() => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576);
  console.log(JSON.stringify({ coldStartMs: coldStart, catalogReadyMs: catalogReady, keystrokeMs: typed, rowsOnPage: rows, rendererHeapMb: Math.round(heapMb) }));

  expect(coldStart).toBeLessThan(3000 * 3);
  expect(catalogReady).toBeLessThan(10000);
  expect(Math.max(...typed)).toBeLessThan(1000);
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThanOrEqual(100);
});
