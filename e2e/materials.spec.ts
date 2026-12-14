import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S53: window materials degrade to solid, only the top bar and sidebar are ever see-through, and the system accent is readable.
let launched: LaunchedApp | undefined;
test.afterEach(async () => { await launched?.close(); launched = undefined; });

const start = async (env: Record<string, string> = {}) => {
  launched = await launchApp({ env, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  // The material tests check the look with transparency allowed. A CI runner may have "Reduce transparency" switched on
  // in its operating system, which would make the bars solid for reasons unrelated to this test, so the page is told
  // "no-preference" here. The app's own reduce-transparency handling is covered by the unit tests in lib/materials.
  const session = await launched.page.context().newCDPSession(launched.page);
  await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'no-preference' }] });
  return launched.page;
};
const alpha = (page: import('@playwright/test').Page, selector: string) => page.evaluate((sel) => {
  // Computed colours come back as rgb(...), rgba(...) or, for color-mix, color(srgb r g b / a).
  const colour = getComputedStyle(document.querySelector(sel)!).backgroundColor;
  const slash = /\/\s*([0-9.]+%?)\s*\)/.exec(colour);
  if (slash) return slash[1].endsWith('%') ? Number(slash[1].slice(0, -1)) / 100 : Number(slash[1]);
  const m = /rgba?\(([^)]+)\)/.exec(colour);
  if (!m) return 1;
  const parts = m[1].split(/[ ,/]+/).filter(Boolean);
  return parts.length > 3 ? Number(parts[3]) : 1;
}, selector);

test('by default the bars are solid (the tests force "none"), and the app reports it', async () => {
  const page = await start();
  await expect(page.locator('html')).toHaveAttribute('data-material', 'none');
  expect(await alpha(page, '.topbar')).toBe(1);
});

test('with a material the top bar and sidebar are see-through, but the work area stays solid', async () => {
  const page = await start({ REQZEN_MATERIAL: 'vibrancy' });
  await expect(page.locator('html')).toHaveAttribute('data-material', 'vibrancy');
  // Wait for the material CSS to be applied; computed alpha may not update immediately
  await expect.poll(async () => await alpha(page, '.topbar'), { timeout: 5000 }).toBeLessThan(1);
  expect(await alpha(page, '.main-content')).toBe(1);
});

test('forced colours (a high-contrast theme) make every bar solid even with a material on', async () => {
  const page = await start({ REQZEN_MATERIAL: 'mica' });
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await alpha(page, '.topbar')).toBe(1);
});

test('"Follow system" accent is applied and readable, and choosing another palette removes it', async () => {
  test.skip(process.platform === 'linux', 'Linux gives no system accent colour.');
  const page = await start();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Follow system' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'system');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).not.toBe('');
  const ratio = await page.evaluate(() => {
    // Let the browser resolve the custom properties to rgb(), whatever notation they were written in.
    const rgbOf = (name: string) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      document.body.appendChild(probe);
      const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(probe).color);
      probe.remove();
      return m ? m[1].split(/[ ,/]+/).filter(Boolean).slice(0, 3).map(Number) : [NaN, NaN, NaN];
    };
    const lum = ([r, g, b]: number[]) => { const c = [r, g, b].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const [hi, lo] = [lum(rgbOf('--accent')), lum(rgbOf('--surface'))].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  await page.getByRole('button', { name: 'Ocean blue' }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('');
});
