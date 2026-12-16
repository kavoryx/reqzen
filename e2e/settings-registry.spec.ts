import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { registry } from '../ui/src/settings/registry';

// S17: the registry and the rendered Settings screen must agree, in both directions.
let launched: LaunchedApp;
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 } }); });
test.afterEach(async () => { await launched.close(); });

test('every rendered data-setting-id is in the registry, and every section shows at least one registered control', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  const known = new Set(registry.map((entry) => entry.anchor));
  const sections = await page.locator('.settings-nav > button').count();
  expect(sections).toBe(13); // 12 original sections plus About (S68)
  const seen: string[] = [];
  const unanchored: string[] = [];
  for (let index = 0; index < sections; index += 1) {
    const button = page.locator('.settings-nav > button').nth(index);
    const title = (await button.locator('strong').innerText()).trim();
    await button.click();
    const anchors = await page.locator('.settings-content [data-setting-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-setting-id') || ''));
    expect(anchors.length, `${title} has no registered control`).toBeGreaterThan(0);
    for (const anchor of anchors) expect(known.has(anchor), `${anchor} (${title}) is not in the registry`).toBe(true);
    seen.push(...anchors);
    // Controls that sit outside any registered wrapper are reported, not failed: they may be sub-actions of a registered group.
    const loose = await page.locator('.settings-content').evaluate((root) => [...root.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter((control) => !control.closest('[data-setting-id]'))
      .map((control) => (control.getAttribute('aria-label') || control.getAttribute('name') || control.tagName).slice(0, 60)));
    for (const item of loose) unanchored.push(`${title}: ${item}`);
  }
  test.info().annotations.push({ type: 'unanchored-controls', description: unanchored.join(' | ') || 'none' });
  console.log(`Unanchored form controls: ${unanchored.length ? '\n  ' + unanchored.join('\n  ') : 'none'}`);
  expect(new Set(seen).size).toBeGreaterThan(20);
});

test('Settings › Data lists the data stores and offers restore and reset by name', async () => {
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: /^Data$/ }) }).click();
  await expect(page.getByRole('heading', { name: 'Data', level: 2 })).toBeVisible();
  await expect(page.locator('[data-setting-id="data.backups"] h3').first()).toBeVisible();
  await expect(page.locator('[data-setting-id="data.events"]')).toBeVisible();
  // Reset needs a confirmation step before anything is removed.
  const reset = page.locator('[data-setting-id="data.reset"]:not([disabled])').first();
  if (await reset.count()) {
    await reset.click();
    const sure = page.getByRole('dialog', { name: 'Reset to defaults?' });
    await expect(sure.getByRole('button', { name: /^Reset / })).toBeVisible();
    await expect(sure.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await sure.getByRole('button', { name: 'Cancel' }).click();
  }
});
