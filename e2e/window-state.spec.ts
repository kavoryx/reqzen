import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S52: the window opens at the size it had last time, keeps its state in a small file, and a damaged file is ignored.
let launched: LaunchedApp | undefined;
test.afterEach(async () => { await launched?.close(); launched = undefined; });

const bounds = () => launched!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());

async function expectInitialSize(actual: { width: number; height: number }, requested: { width: number; height: number }) {
  if (process.platform !== 'win32') {
    expect(actual.width).toBe(requested.width);
    expect(actual.height).toBe(requested.height);
    return;
  }
  const workArea = await launched!.app.evaluate(({ BrowserWindow, screen }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).workArea);
  // Windows can constrain initial bounds to the work area and round the native frame at fractional display scales.
  expect(Math.abs(actual.width - Math.max(1024, Math.min(requested.width, workArea.width)))).toBeLessThanOrEqual(5);
  expect(Math.abs(actual.height - Math.max(520, Math.min(requested.height, workArea.height)))).toBeLessThanOrEqual(5);
}

test('the window opens at the saved size, and moving or resizing it is saved', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'window-state.json'), JSON.stringify({ width: 1111, height: 777, x: 80, y: 90 })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  const first = await bounds();
  await expectInitialSize(first, { width: 1111, height: 777 });
  await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1234, 801));
  const resized = await bounds();
  expect(Math.abs(resized.width - 1234)).toBeLessThanOrEqual(process.platform === 'win32' ? 5 : 0);
  expect(Math.abs(resized.height - 801)).toBeLessThanOrEqual(process.platform === 'win32' ? 5 : 0);
  const file = path.join(launched.userData, 'window-state.json');
  await expect.poll(() => JSON.parse(fs.readFileSync(file, 'utf8')).width, { timeout: 5000 }).toBe(resized.width);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(saved.height).toBe(resized.height);
  expect(saved.maximized).toBe(false);
});

test('a damaged state file is ignored and the window opens at the normal size', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'window-state.json'), '{not json') });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  const b = await bounds();
  await expectInitialSize(b, { width: 1280, height: 860 });
});

test('a window saved far off every screen opens on screen', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'window-state.json'), JSON.stringify({ width: 1200, height: 800, x: 90000, y: 90000 })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  const b = await bounds();
  const onScreen = await launched.app.evaluate(({ screen }, r) => screen.getAllDisplays().some((d) => r.x < d.bounds.x + d.bounds.width && r.x + r.width > d.bounds.x && r.y < d.bounds.y + d.bounds.height && r.y + r.height > d.bounds.y), b);
  expect(onScreen).toBe(true);
});

test('Settings still opens in place when the Settings window flag is off', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});
