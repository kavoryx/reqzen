import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { openOperation } from './helpers/journey';

// S50: the application menu is built from the command registry. Labels and shortcuts match the platform, items follow
// the state of the app, and the same commands run from the menu and from the keyboard.
let launched: LaunchedApp;
const mac = process.platform === 'darwin';

test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:9' })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

interface MenuItemInfo { id: string; label: string; accelerator: string | null; enabled: boolean }
async function menuItems(): Promise<MenuItemInfo[]> {
  return launched.app.evaluate(({ Menu }) => {
    const out: Array<{ id: string; label: string; accelerator: string | null; enabled: boolean }> = [];
    const walk = (items: Electron.MenuItem[]) => {
      for (const item of items) {
        if (item.id) out.push({ id: item.id, label: item.label, accelerator: item.accelerator ? String(item.accelerator) : null, enabled: item.enabled });
        if (item.submenu) walk(item.submenu.items);
      }
    };
    walk(Menu.getApplicationMenu()?.items ?? []);
    return out;
  });
}
const item = async (id: string) => (await menuItems()).find((entry) => entry.id === id);

test('the menu carries the registry commands with the platform shortcut', async () => {
  const settings = await item('app.settings');
  expect(settings?.label).toBe('Settings…');
  expect(settings?.accelerator).toBe('CmdOrCtrl+,');
  expect((await item('palette.toggle'))?.accelerator).toBe('CmdOrCtrl+K');
  expect((await item('request.send'))?.accelerator).toBe('CmdOrCtrl+Return');
  const ids = (await menuItems()).map((entry) => entry.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test('items are disabled until they can run, and enabled when they can', async () => {
  await expect.poll(async () => (await item('request.send'))?.enabled).toBe(false);
  expect((await item('snapshot.remove'))?.enabled).toBe(false);
  await launched.page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await expect.poll(async () => (await item('snapshot.remove'))?.enabled).toBe(true);
  await openOperation(launched.page, '/health');
  await expect.poll(async () => (await item('request.send'))?.enabled).toBe(true);
  await launched.page.getByRole('button', { name: 'Close request' }).click();
  await expect.poll(async () => (await item('request.send'))?.enabled).toBe(false);
});

test('Settings opens from its shortcut and from the menu item', async () => {
  await launched.page.keyboard.press(mac ? 'Meta+,' : 'Control+,');
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await launched.page.getByRole('button', { name: 'Home' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toHaveCount(0);
  await launched.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('app.settings')?.click(); });
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
});

test('a menu item runs the same action as its button: Find opens the find bar', async () => {
  await launched.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('find.open')?.click(); });
  await expect(launched.page.locator('#find-input')).toBeFocused();
});

test('the shortcut list shows the registry shortcuts in the platform style', async () => {
  await launched.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('help.shortcuts')?.click(); });
  const dialog = launched.page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(mac ? '⌘ K' : 'Ctrl+K');
  await expect(dialog).toContainText(mac ? '⌘ ,' : 'Ctrl+,');
  await expect(dialog).toContainText(mac ? '⌘ ↵' : 'Ctrl+Enter');
});
