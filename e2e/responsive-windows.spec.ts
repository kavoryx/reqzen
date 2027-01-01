import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// Screens must fit every window size the app allows (nothing scrolls sideways, dialogs stay on screen), and dialogs can be resized.
let launched: LaunchedApp;
test.beforeEach(async () => { launched = await launchApp({ size: { width: 1440, height: 1000 } }); });
test.afterEach(async () => { await launched.close(); });

async function resize(width: number, height: number) {
  await launched.app.evaluate(({ BrowserWindow }, size) => { BrowserWindow.getAllWindows()[0].setSize(size.width, size.height); }, { width, height });
  await launched.page.waitForTimeout(300);
}
const overflow = () => launched.page.evaluate(() => ({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth }));

const SIZES: Array<[number, number]> = [[800, 560], [1024, 700], [1440, 900], [1920, 1080], [2560, 1300]];

test('the window cannot be made smaller than the supported minimum, and larger windows are allowed', async () => {
  const minimum = await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  expect(minimum[0]).toBeLessThanOrEqual(800);
  expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isResizable())).toBe(true);
});

for (const [width, height] of SIZES) {
  test(`Home, Settings and a dialog fit a ${width} x ${height} window`, async () => {
    const { page } = launched;
    await resize(width, height);
    const home = await overflow();
    expect(home.scroll, `Home scrolls sideways at ${width}px`).toBeLessThanOrEqual(home.inner + 1);

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    const settings = await overflow();
    expect(settings.scroll, `Settings scrolls sideways at ${width}px`).toBeLessThanOrEqual(settings.inner + 1);

    await page.getByRole('button', { name: 'Reqzen home' }).click();
    await page.getByRole('button', { name: /Scan from GitHub/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Scan from GitHub' });
    await expect(dialog).toBeVisible();
    const box = await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: window.innerWidth, h: window.innerHeight }; });
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.right).toBeLessThanOrEqual(box.w + 1);
    expect(box.top).toBeGreaterThanOrEqual(-1);
    expect(box.bottom).toBeLessThanOrEqual(box.h + 1);
  });
}

async function openDialog() {
  await launched.page.getByRole('button', { name: /Scan from GitHub/i }).first().click();
  const dialog = launched.page.getByRole('dialog', { name: 'Scan from GitHub' });
  await expect(dialog).toBeVisible();
  return dialog;
}
const widthOf = (dialog: ReturnType<LaunchedApp['page']['getByRole']>) => dialog.evaluate((el) => el.getBoundingClientRect().width);

test('a dialog can be resized by dragging its corner, is remembered, and resets with a double-click', async () => {
  const { page } = launched;
  let dialog = await openDialog();
  const before = await widthOf(dialog);
  const grip = dialog.getByRole('button', { name: 'Resize dialog' });
  const at = (await grip.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 80, at.y + at.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  const after = await widthOf(dialog);
  expect(after, 'the dialog grew').toBeGreaterThan(before + 100);
  expect(after, 'the dialog stays inside the window').toBeLessThanOrEqual(1440 - 48 + 1);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  dialog = await openDialog();
  expect(Math.abs((await widthOf(dialog)) - after), 'the chosen size is kept').toBeLessThan(2);

  await dialog.getByRole('button', { name: 'Resize dialog' }).dblclick();
  expect(Math.abs((await widthOf(dialog)) - before), 'double-click goes back to the normal size').toBeLessThan(2);
});

test('a dialog can be resized with the arrow keys when the grip has focus', async () => {
  const dialog = await openDialog();
  const before = await widthOf(dialog);
  const grip = dialog.getByRole('button', { name: 'Resize dialog' });
  await grip.focus();
  await launched.page.keyboard.press('ArrowRight');
  await launched.page.keyboard.press('Shift+ArrowRight');
  expect(await widthOf(dialog)).toBeGreaterThan(before + 100);
  await launched.page.keyboard.press('Home');
  expect(Math.abs((await widthOf(dialog)) - before)).toBeLessThan(2);
  await expect(dialog, 'Home resets, it does not close the dialog').toBeVisible();
});
