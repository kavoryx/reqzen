import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// Automatic accessibility checks on the four main screens. Serious and critical findings fail the test;
// to accept a known issue, add its rule id to KNOWN with a reason and a plan to fix it.
const KNOWN: Record<string, string> = {};

let launched: LaunchedApp;
let workspace: Workspace;
test.beforeEach(async () => { workspace = await makeWorkspace(); launched = await launchApp({ size: { width: 1280, height: 800 } }); });
test.afterEach(async () => { await launched.close(); await workspace.stop(); });

async function check(name: string) {
  // Legacy mode: the default opens a second page, which an Electron window does not support.
  const results = await new AxeBuilder({ page: launched.page }).setLegacyMode(true).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '') && !(v.id in KNOWN));
  // Each finding lists its rule, how many elements it affects and the first few (selector, plus colours for contrast).
  const describe = (v: (typeof serious)[number]) => {
    const nodes = v.nodes.slice(0, 5).map((n) => {
      const data = (n.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string };
      const colours = data.fgColor ? ` [${data.fgColor} on ${data.bgColor}, ${data.contrastRatio}, needs ${data.expectedContrastRatio}]` : '';
      return `    ${n.target.join(' ')}${colours}`;
    });
    return `${v.id}: ${v.help} (${v.nodes.length})\n${nodes.join('\n')}`;
  };
  expect(serious.map(describe), `${name} accessibility`).toEqual([]);
}

test('Home', async () => { await check('Home'); });
test('Catalog', async () => { await openFixtureCatalog(launched, workspace); await check('Catalog'); });
test('Builder', async () => {
  await openFixtureCatalog(launched, workspace);
  await openOperation(launched.page, '/shop/v1/items');
  await expect(launched.page.locator('.request-panel')).toHaveCSS('opacity', '1');
  await check('Builder');
});
test('Settings', async () => {
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await check('Settings');
});
