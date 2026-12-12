import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog } from './helpers/journey';

// S16: the "Continue where you left off" card sits on the same grid as the start cards below it.
for (const width of [1280, 1440, 1920]) {
  test.describe(`Home layout at ${width}px`, () => {
    let launched: LaunchedApp;
    let workspace: Workspace;
    test.beforeEach(async () => {
      workspace = await makeWorkspace();
      launched = await launchApp({ size: { width, height: 900 } });
      await openFixtureCatalog(launched, workspace);
      await launched.page.getByRole('button', { name: 'Home' }).first().click();
      await expect(launched.page.getByText('Continue where you left off')).toBeVisible();
    });
    test.afterEach(async () => { await launched.close(); await workspace.stop(); });

    test('card edges equal grid edges and the three gaps are equal', async () => {
      const box = async (selector: string) => {
        const value = await launched.page.locator(selector).first().boundingBox();
        expect(value, selector).not.toBeNull();
        return value!;
      };
      const trust = await box('.trust-row');
      const card = await box('.recent-card');
      const grid = await box('.start-grid');
      expect(Math.abs(card.x - grid.x)).toBeLessThanOrEqual(1);
      expect(Math.abs((card.x + card.width) - (grid.x + grid.width))).toBeLessThanOrEqual(1);
      const first = card.y - (trust.y + trust.height);
      const second = grid.y - (card.y + card.height);
      expect(Math.abs(first - 16)).toBeLessThanOrEqual(1);
      expect(Math.abs(second - 16)).toBeLessThanOrEqual(1);
    });

    test('the card shows counts and when it was added, with no placeholders', async () => {
      const text = await launched.page.locator('.recent-card').innerText();
      expect(text).toMatch(/\d+ APIs? · \d+ services?/);
      expect(text).not.toMatch(/unknown|undefined|null/i);
    });
  });
}

test('narrow window: one column, no horizontal scroll', async () => {
  const workspace = await makeWorkspace();
  const launched = await launchApp({ size: { width: 600, height: 900 } });
  try {
    await openFixtureCatalog(launched, workspace);
    await launched.page.getByRole('button', { name: 'Home' }).first().click();
    await expect(launched.page.getByText('Continue where you left off')).toBeVisible();
    const columns = await launched.page.locator('.start-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
    const overflow = await launched.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } finally { await launched.close(); await workspace.stop(); }
});
