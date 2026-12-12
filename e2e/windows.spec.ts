import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S71: a second window shows the same workspace, and a change saved in one window appears in the other without a reload.
let launched: LaunchedApp;
const seedDone = (userData: string) => fs.writeFileSync(`${userData}/doc-agent-settings.json`, JSON.stringify({ firstRunCompleted: true }));
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: seedDone }); });
test.afterEach(async () => { await launched.close(); });

test('New Window opens a second window and is told when the first window saves', async () => {
  const first = launched.page;
  const opened = launched.app.waitForEvent('window');
  await launched.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('window.new')?.click(); });
  const second = await opened;
  await second.waitForLoadState('domcontentloaded');
  await expect(second.getByRole('heading', { level: 1 })).toBeVisible();
  expect(second.url()).toContain('window=secondary');
  // The second window is told when the first one saves.
  const told = second.evaluate(() => new Promise<boolean>((resolve) => {
    const bridge = (window as unknown as { desktop: { onWorkspaceChanged: (cb: () => void) => () => void } }).desktop;
    const off = bridge.onWorkspaceChanged(() => { off(); resolve(true); });
  }));
  await first.evaluate(async () => {
    const bridge = (window as unknown as { desktop: Record<string, (...a: unknown[]) => Promise<unknown>> }).desktop;
    await bridge.saveVariable({ name: 'shared', value: 'one', byEnvironment: {} });
  });
  expect(await told).toBe(true);
  // Both windows read the same saved item.
  const names = await second.evaluate(async () => {
    const bridge = (window as unknown as { desktop: Record<string, () => Promise<{ variables: Array<{ name: string }> }>> }).desktop;
    return (await bridge.listVariables()).variables.map((v) => v.name);
  });
  expect(names).toContain('shared');
});
