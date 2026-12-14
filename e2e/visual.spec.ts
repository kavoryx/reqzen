import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// Home, Catalog, Builder and Settings, in light and dark, at two window sizes. Baselines live in e2e/baselines/<platform>/.
// CI runners draw fonts and scaling differently from the laptop the baselines were made on. On CI these comparisons are
// skipped unless REQZEN_VISUAL=1 (the visual-baselines workflow sets it to refresh them); locally they always run.
const SKIP_ON_CI = !!process.env.CI && process.env.REQZEN_VISUAL !== '1';
const CI_REASON = 'Screenshot baselines are recorded on the laptop; CI renders differently. Refresh with the visual-baselines workflow.';
test.skip(process.platform !== 'darwin', 'Visual baselines are maintained only for macOS.');
test.skip(SKIP_ON_CI, CI_REASON);

const SIZES = [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }];
const THEMES = ['light', 'dark'] as const;

for (const size of SIZES) {
  for (const theme of THEMES) {
    test.describe(`${size.width}x${size.height} ${theme}`, () => {
      let launched: LaunchedApp;
      let workspace: Workspace;
      test.beforeEach(async () => {
        workspace = await makeWorkspace();
        // The baselines were taken before Streams existed, so the Streams button (shown when the protocols flag is on) is kept out of them.
        launched = await launchApp({ size, env: { REQZEN_FLAGS: 'protocols=off' } });
        // Fix the theme before anything is captured. The app follows the system unless told otherwise.
        await launched.app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
        await launched.page.emulateMedia({ colorScheme: theme });
      });
      test.afterEach(async () => { await launched.close(); await workspace.stop(); });

      const tag = `${size.width}x${size.height}-${theme}`;
      // Volatile text (times, ports, temp paths) is masked so a baseline only changes when the design does.
      const masks = (page: LaunchedApp['page']) => [page.locator('.response-meta'), page.locator('.snapshot-source small'), page.locator('.request-url-row code'), page.locator('.toast')];

      test('home', async () => {
        await expect(launched.page).toHaveScreenshot(`home-${tag}.png`);
      });
      test('catalog', async () => {
        await openFixtureCatalog(launched, workspace);
        await expect(launched.page).toHaveScreenshot(`catalog-${tag}.png`, { mask: masks(launched.page) });
      });
      test('builder', async () => {
        await openFixtureCatalog(launched, workspace);
        await openOperation(launched.page, '/shop/v1/items');
        // Capture the dialog only: the catalog behind it holds generated ids and a fading toast.
        await expect(launched.page.locator('.toast')).toHaveCount(0, { timeout: 15000 });
        await launched.page.evaluate(() => document.fonts.ready);
        await expect(launched.page.getByRole('dialog', { name: 'Request builder' })).toHaveScreenshot(`builder-${tag}.png`, { mask: masks(launched.page) });
      });
      test('settings', async () => {
        await launched.page.getByRole('button', { name: 'Settings' }).first().click();
        await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
        await expect(launched.page).toHaveScreenshot(`settings-${tag}.png`);
      });
    });
  }
}
