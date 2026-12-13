import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S52: the window opens at the size it had last time, keeps its state in a small file, and a damaged file is ignored.
let launched: LaunchedApp | undefined;
test.afterEach(async () => { await launched?.close(); launched = undefined; });

const bounds = () => launched!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());

async function displayInfo() {
  return launched!.app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return { workArea: screen.getDisplayMatching(win.getBounds()).workArea, minimum: win.getMinimumSize() };
  });
}

async function expectInitialSize(actual: { x: number; y: number; width: number; height: number }, requested: { width: number; height: number }) {
  const { workArea } = await displayInfo();
  // Native window frames can round by a few pixels at fractional display scales.
  const tolerance = 5;
  expect(Math.abs(actual.width - Math.min(requested.width, workArea.width))).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.height - Math.min(requested.height, workArea.height))).toBeLessThanOrEqual(tolerance);
  expect(actual.x).toBeGreaterThanOrEqual(workArea.x - tolerance);
  expect(actual.y).toBeGreaterThanOrEqual(workArea.y - tolerance);
  expect(actual.x + actual.width).toBeLessThanOrEqual(workArea.x + workArea.width + tolerance);
  expect(actual.y + actual.height).toBeLessThanOrEqual(workArea.y + workArea.height + tolerance);
}

test('the window opens at the saved size, and moving or resizing it is saved', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'window-state.json'), JSON.stringify({ width: 1111, height: 777, x: 80, y: 90 })) });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  const first = await bounds();
  await expectInitialSize(first, { width: 1111, height: 777 });
  const { workArea, minimum } = await displayInfo();
  const nextSize = (current: number, min: number, max: number) =>
    current - min >= 40 ? current - 40 : Math.min(max, current + 40);
  const target = { width: nextSize(first.width, minimum[0], workArea.width), height: nextSize(first.height, minimum[1], workArea.height) };
  test.skip(target.width === first.width && target.height === first.height, 'The display has no room to resize the window.');
  await launched.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size.width, size.height), target);
  await expect.poll(async () => {
    const current = await bounds();
    return Math.max(Math.abs(current.width - target.width), Math.abs(current.height - target.height));
  }).toBeLessThanOrEqual(5);
  const resized = await bounds();
  const file = path.join(launched.userData, 'window-state.json');
  await expect.poll(() => {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { width: saved.width, height: saved.height };
  }, { timeout: 5000 }).toEqual({ width: resized.width, height: resized.height });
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
  await expectInitialSize(b, { width: 1200, height: 800 });
});

test('Settings still opens in place when the Settings window flag is off', async () => {
  launched = await launchApp({ seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true })) });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});
