import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S70: open requests are tabs, unsent edits are kept as drafts, and a crash loses neither.
let workspace: Workspace;
const launches: LaunchedApp[] = [];
test.beforeEach(async () => { workspace = await makeWorkspace(); });
test.afterEach(async () => {
  for (const l of launches.splice(0)) await l.app.close().catch(() => undefined);
  await workspace.stop();
});

const sessionText = (userData: string) => { try { return fs.readFileSync(path.join(userData, 'session.json'), 'utf8'); } catch { return ''; } };
const wait = async (fn: () => boolean, ms = 10000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); } };

async function twoTabs() {
  const first = await launchApp({ size: { width: 1440, height: 1100 } });
  launches.push(first);
  await openFixtureCatalog(first, workspace);
  await openOperation(first.page, '/health');
  await first.page.getByRole('button', { name: 'Close request' }).click();
  await openOperation(first.page, '{itemId}');
  await first.page.getByLabel(/^itemId/).first().fill('42');
  return first;
}

test('after a crash the tabs and the unsent edit come back, and closing an edited tab asks first', async () => {
  const first = await twoTabs();
  await expect(first.page.getByRole('tablist', { name: 'Open requests' })).toBeVisible();
  await wait(() => sessionText(first.userData).includes('"42"'));
  // On Windows Playwright's process can be a launcher rather than Electron's main process.
  const mainPid = await first.app.evaluate(() => process.pid);
  const closed = new Promise<void>((resolve) => first.app.once('close', resolve));
  process.kill(mainPid, 'SIGKILL');
  await closed;

  const second = await launchApp({ size: { width: 1440, height: 1100 }, userData: first.userData });
  launches.push(second);
  const banner = second.page.getByRole('status').filter({ hasText: /Restored 2 open requests, 1 with edits/ });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Reopen' }).click();
  await expect(second.page.getByRole('heading', { name: 'Request builder' })).toBeVisible();
  await expect(second.page.getByLabel(/^itemId/).first()).toHaveValue('42');
  const tabs = second.page.getByRole('tablist', { name: 'Open requests' });
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await expect(tabs.getByRole('img', { name: 'Unsent edits' })).toHaveCount(1);

  // Switching tabs and back keeps the edit.
  await tabs.getByRole('tab').first().click();
  await expect(second.page.getByLabel(/^itemId/)).toHaveCount(0);
  await tabs.getByRole('tab').nth(1).click();
  await expect(second.page.getByLabel(/^itemId/).first()).toHaveValue('42');

  // Closing the edited tab asks; Cancel keeps it.
  await tabs.getByRole('button', { name: /^Close tab/ }).nth(1).click();
  const ask = second.page.getByRole('dialog', { name: 'Close this tab and discard its edits?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await tabs.getByRole('button', { name: /^Close tab/ }).nth(1).click();
  await second.page.getByRole('dialog', { name: 'Close this tab and discard its edits?' }).getByRole('button', { name: 'Discard edits' }).click();
  await expect(second.page.getByRole('tablist', { name: 'Open requests' })).toHaveCount(0);
});

test('with Restore turned off nothing is brought back and nothing is kept', async () => {
  const first = await launchApp({ size: { width: 1440, height: 1100 } });
  launches.push(first);
  await openFixtureCatalog(first, workspace);
  await openOperation(first.page, '/health');
  await wait(() => sessionText(first.userData).includes('"operationId"'));
  await first.page.getByRole('button', { name: 'Close request' }).click();
  await first.page.getByRole('button', { name: 'Settings' }).first().click();
  await first.page.locator('.settings-nav > button').filter({ has: first.page.locator('strong', { hasText: /^Privacy/ }) }).first().click();
  const restore = first.page.getByLabel('Restore my open requests when Reqzen starts');
  await expect(restore).toBeChecked();
  await restore.click();
  await expect(restore).not.toBeChecked();
  const prefs = () => { try { return fs.readFileSync(path.join(first.userData, 'preferences.json'), 'utf8'); } catch { return ''; } };
  await wait(() => /"restoreLastSession":\s*false/.test(prefs()));
  await first.app.close();
  const second = await launchApp({ size: { width: 1440, height: 1100 }, userData: first.userData });
  launches.push(second);
  await expect(second.page.getByRole('status').filter({ hasText: /Restored/ })).toHaveCount(0);
  await wait(() => JSON.parse(sessionText(first.userData) || '{"tabs":[]}').tabs.length === 0);
});
