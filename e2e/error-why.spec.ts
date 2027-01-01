import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// On an error message, "Why?" opens Help. With a dialog open (here "Scan from GitHub"), the button used to be squeezed
// under the close button and Help opened behind that dialog, so it looked as if nothing happened.
let launched: LaunchedApp;
test.afterEach(async () => { await launched.close(); });

test('Why? on an error message is fully visible, and Help opens on top of the open dialog', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await page.getByRole('button', { name: /Scan from GitHub/i }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Scan from GitHub' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /Repository/ }).fill('???');
  await dialog.getByRole('button', { name: /Find projects/ }).click();
  const toast = page.getByRole('alert').filter({ hasText: /repository and folder addresses/i });
  await expect(toast).toBeVisible();
  const why = toast.getByRole('button', { name: 'Why?' });
  const close = toast.getByRole('button', { name: 'Dismiss notification' });
  const a = (await why.boundingBox())!;
  const b = (await close.boundingBox())!;
  expect(a.width, 'the whole word fits').toBeGreaterThanOrEqual(40);
  expect(a.x + a.width, 'Why? does not run under the close button').toBeLessThanOrEqual(b.x + 1);
  await why.click();
  const help = page.getByRole('dialog', { name: 'Help' });
  await expect(help).toBeVisible();
  const box = (await help.boundingBox())!;
  const onTop = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.help-panel'), [box.x + box.width / 2, box.y + 40]);
  expect(onTop, 'Help is drawn above the dialog that was open').toBe(true);
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(dialog).toBeVisible();
});
