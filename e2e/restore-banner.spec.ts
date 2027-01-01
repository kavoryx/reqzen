import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// "Restored N open requests, M with edits you had not sent" used to be drawn above the top bar, in the strip where the
// window buttons are (the macOS traffic lights, the Windows buttons), and the two overlapped. The notice now sits
// below the top bar and never reaches the title-bar strip.
let workspace: Workspace;
const launches: LaunchedApp[] = [];
test.beforeEach(async () => { workspace = await makeWorkspace(); });
test.afterEach(async () => {
  for (const l of launches.splice(0)) await l.app.close().catch(() => undefined);
  await workspace.stop();
});

const sessionText = (userData: string) => { try { return fs.readFileSync(path.join(userData, 'session.json'), 'utf8'); } catch { return ''; } };
const wait = async (fn: () => boolean, ms = 10000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

async function crashWithTwoTabs() {
  const first = await launchApp({ size: { width: 1440, height: 1100 } });
  launches.push(first);
  await openFixtureCatalog(first, workspace);
  await openOperation(first.page, '/health');
  await first.page.getByRole('button', { name: 'Close request' }).click();
  await openOperation(first.page, '{itemId}');
  await first.page.getByLabel(/^itemId/).first().fill('42');
  await wait(() => sessionText(first.userData).includes('"42"'));
  const mainPid = await first.app.evaluate(() => process.pid);
  const closed = new Promise<void>((resolve) => first.app.once('close', resolve));
  process.kill(mainPid, 'SIGKILL');
  await closed;
  return first;
}

for (const size of [{ width: 1440, height: 1000 }, { width: 900, height: 700 }, { width: 800, height: 600 }]) {
  test(`the restored-requests notice sits below the top bar and never over the window buttons (${size.width}x${size.height})`, async () => {
    const first = await crashWithTwoTabs();
    const second = await launchApp({ size, userData: first.userData });
    launches.push(second);
    const banner = second.page.locator('.restore-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Restored 2 open requests, 1 with edits you had not sent/);
    const bar = await second.page.locator('.topbar').boundingBox();
    const note = await banner.boundingBox();
    if (!bar || !note) throw new Error('the top bar or the notice has no box');
    expect(note.y, 'the notice starts below the top bar').toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    // The window buttons live inside the top bar's strip: nothing of the notice may be there.
    expect(note.y).toBeGreaterThanOrEqual(40);
    // Its text and buttons stay inside the window, whatever its width.
    expect(note.x).toBeGreaterThanOrEqual(0);
    expect(note.x + note.width).toBeLessThanOrEqual(size.width + 1);
    for (const name of ['Reopen', 'Dismiss']) {
      const box = await banner.getByRole('button', { name }).boundingBox();
      if (!box) throw new Error(`${name} has no box`);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
      expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    }
    // The page below it is not pushed out of the window.
    expect(await second.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await banner.getByRole('button', { name: 'Dismiss' }).click();
    await expect(banner).toHaveCount(0);
  });
}
