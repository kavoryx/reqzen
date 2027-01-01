import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// Copy buttons use the browser clipboard API. Reqzen denies every browser permission except copying from its own page; if that
// one is lost, every copy (including "Copy token") fails with "Write permission denied". This reads the real system clipboard.
let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await launched.app.evaluate(({ clipboard }) => { clipboard.writeText('before'); });
  await launched.page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

test('Copy path puts the path on the system clipboard (the permission for copying is granted)', async () => {
  const { page } = launched;
  const row = page.locator('.operation-row').first();
  await row.click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions' }).getByRole('menuitem', { name: 'Copy path' }).click();
  await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).not.toBe('before');
  const copied = await launched.app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied, 'a path such as /shop/v1/items').toMatch(/^\/[\w\-{}/.]+$/);
});

test('the page may copy but may not read the clipboard', async () => {
  const { page } = launched;
  const result = await page.evaluate(async () => {
    const out: Record<string, string> = {};
    try { await navigator.clipboard.writeText('reqzen-copy-check'); out.write = 'ok'; } catch (error) { out.write = String(error); }
    try { await navigator.clipboard.readText(); out.read = 'allowed'; } catch { out.read = 'denied'; }
    return out;
  });
  expect(result.write).toBe('ok');
  expect(result.read).toBe('denied');
  expect(await launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('reqzen-copy-check');
});
