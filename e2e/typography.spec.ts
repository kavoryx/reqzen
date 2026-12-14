import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S48: no text below the platform minimum (11px on macOS, 12px on Windows and Linux), both densities usable, and the layout survives 200% zoom.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1280, height: 900 } });
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

/** Every visible element that has its own text and a computed size below the minimum. */
async function smallText(page: Page): Promise<{ min: number; platform: string; found: string[] }> {
  return page.evaluate(() => {
    const platform = document.documentElement.dataset.platform || '';
    const min = platform === 'mac' ? 11 : 12;
    const found: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      if (el.closest('.sr-only') || el.classList.contains('sr-only')) continue;
      const own = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0);
      if (!own || el.getClientRects().length === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const size = parseFloat(style.fontSize);
      if (size < min - 0.01) found.push(`${size}px  ${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]}  "${(el.textContent || '').trim().slice(0, 30)}"`);
    }
    return { min, platform, found: found.slice(0, 15) };
  });
}

test('the platform is set on the page and no visible text is below the minimum on any main screen', async () => {
  const page = launched.page;
  const first = await smallText(page);
  expect(['mac', 'win', 'linux']).toContain(first.platform);
  expect(first.found, 'Home').toEqual([]);
  await openFixtureCatalog(launched, workspace);
  expect((await smallText(page)).found, 'Catalog').toEqual([]);
  await openOperation(page, '/shop/v1/items/{itemId}', 'GET');
  expect((await smallText(page)).found, 'Request builder').toEqual([]);
  await page.getByRole('button', { name: 'Close request' }).click();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  expect((await smallText(page)).found, 'Settings').toEqual([]);
});

test('Compact density makes controls shorter, keeps them at least 24px, and the choice sticks', async () => {
  const page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const button = page.getByRole('button', { name: 'Reset' }).first();
  const height = async () => (await button.boundingBox())!.height;
  const comfortable = await height();
  expect(comfortable).toBeGreaterThanOrEqual(32);
  await page.getByRole('group', { name: 'Density' }).getByRole('button', { name: 'Compact', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  const compact = await height();
  expect(compact).toBeGreaterThanOrEqual(24);
  expect(compact).toBeLessThan(comfortable);
  expect((await smallText(page)).found).toEqual([]);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('group', { name: 'Density' }).getByRole('button', { name: 'Comfortable', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
});

test('at 200% zoom nothing scrolls sideways and the main controls can still be reached', async ({}, info) => {
  const page = launched.page;
  await openFixtureCatalog(launched, workspace);
  await launched.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2); });
  await page.waitForTimeout(300);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow(), 'Catalog').toBeLessThanOrEqual(1);
  await info.attach('catalog-200', { body: await page.screenshot(), contentType: 'image/png' });
  await expect(page.getByRole('button', { name: 'Settings' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  expect(await overflow(), 'Settings').toBeLessThanOrEqual(1);
  await info.attach('settings-200', { body: await page.screenshot(), contentType: 'image/png' });
});
