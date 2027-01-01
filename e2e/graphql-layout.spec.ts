import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// The GraphQL builder's Arguments, Document and Fields cards must never overlap or spill out, whatever the window width,
// and groups of fields can be folded away without losing the selection.
const repoRoot = path.resolve(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const scanRules = require(path.join(repoRoot, 'lib', 'scanRules.js')) as { GRAPHQL_PRESETS: Record<string, unknown>; validate(rules: unknown): { value: unknown } };

let launched: LaunchedApp;
let dir = '';
test.beforeEach(async () => {
  const built = localScan.buildFromFolders(
    [{ folder: path.join(repoRoot, 'test', 'fixtures', 'graphql-sample'), service: 'shop-service', label: 'sample' }],
    { graphqlRules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value },
  );
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: 'http://127.0.0.1:9' }];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-gqll-'));
  const file = path.join(dir, 'graphql-snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await launched.page.locator('.catalog-command textarea').fill('orders');
  await launched.page.locator('.operation-row').filter({ hasText: 'orders' }).first().click();
  await expect(launched.page.getByRole('region', { name: 'GraphQL request' })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const builder = () => launched.page.getByRole('region', { name: 'GraphQL request' });
const tree = () => builder().getByRole('tree', { name: 'Fields to return' });

async function resize(width: number, height: number) {
  await launched.app.evaluate(({ BrowserWindow }, size) => { BrowserWindow.getAllWindows()[0].setSize(size.width, size.height); }, { width, height });
  await launched.page.waitForTimeout(300);
}

for (const [width, height] of [[1900, 1000], [1300, 900], [1000, 900], [800, 900]]) {
  test(`the three cards stay inside the builder and never overlap at ${width}px wide`, async () => {
    await resize(width, height);
    const boxes = await builder().evaluate((root) => {
      const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return { root: rect(root), cols: [...root.querySelectorAll('.gql-col')].map(rect), overflow: root.scrollWidth - root.clientWidth };
    });
    expect(boxes.cols).toHaveLength(3);
    expect(boxes.overflow, 'the builder must not scroll sideways').toBeLessThanOrEqual(1);
    for (const col of boxes.cols) {
      expect(col.left).toBeGreaterThanOrEqual(boxes.root.left - 1);
      expect(col.right).toBeLessThanOrEqual(boxes.root.right + 1);
    }
    for (let a = 0; a < boxes.cols.length; a += 1) {
      for (let b = a + 1; b < boxes.cols.length; b += 1) {
        const x = boxes.cols[a], y = boxes.cols[b];
        const apart = x.right <= y.left + 1 || y.right <= x.left + 1 || x.bottom <= y.top + 1 || y.bottom <= x.top + 1;
        expect(apart, `card ${a} overlaps card ${b}`).toBe(true);
      }
    }
  });
}

test('a group of fields can be folded away and opened again, and the selection is kept', async () => {
  const { page } = launched;
  const document = builder().getByLabel('GraphQL document');
  await expect(document).toContainText('content {');
  await expect(tree().locator('label', { hasText: 'status' })).toBeVisible();
  await builder().getByRole('button', { name: 'Collapse content', exact: true }).click();
  await expect(tree().locator('label', { hasText: 'status' })).toHaveCount(0);
  await expect(builder().getByRole('button', { name: 'Expand content', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(document, 'folding is only a view: the query is unchanged').toContainText('content {');
  await builder().getByRole('button', { name: 'Expand content', exact: true }).click();
  await expect(tree().locator('label', { hasText: 'status' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Collapse all and Expand all fold every group, and searching opens the groups that match', async () => {
  const collapseAll = builder().getByRole('button', { name: 'Collapse all' });
  const expandAll = builder().getByRole('button', { name: 'Expand all' });
  await expect(expandAll).toBeDisabled();
  await collapseAll.click();
  await expect(tree().locator('label', { hasText: 'status' })).toHaveCount(0);
  await expect(collapseAll).toBeDisabled();
  await builder().getByRole('searchbox', { name: 'Search fields' }).fill('status');
  await expect(tree().locator('label', { hasText: 'status' })).toBeVisible();
  await builder().getByRole('searchbox', { name: 'Search fields' }).fill('');
  await expandAll.click();
  await expect(tree().locator('label', { hasText: 'status' })).toBeVisible();
  await expect(expandAll).toBeDisabled();
});

test('Variables can be folded away and shown again', async () => {
  const variables = builder().getByLabel('Variables (JSON)');
  await expect(variables).toBeVisible();
  await builder().getByText('Variables', { exact: true }).click();
  await expect(variables).toBeHidden();
  await builder().getByText('Variables', { exact: true }).click();
  await expect(variables).toBeVisible();
});
