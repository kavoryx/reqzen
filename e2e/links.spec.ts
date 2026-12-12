import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// SEC-A04: links inside rendered content must never navigate the privileged window or open arbitrary windows.
let launched: LaunchedApp;
test.beforeEach(async () => { launched = await launchApp(); });
test.afterEach(async () => { await launched.close(); });

test('https, javascript: and file: links do not navigate the app window and never open a window', async () => {
  const { page, app } = launched;
  const mainErrors: string[] = [];
  app.process().stderr?.on('data', (chunk) => mainErrors.push(String(chunk)));
  const before = page.url();

  // Record what the main process is asked to do. Confirmations are declined and nothing is opened outside the app.
  await app.evaluate(({ dialog, shell }) => {
    const calls = { dialogs: [] as string[], opened: [] as string[] };
    (globalThis as unknown as { __linkCalls: typeof calls }).__linkCalls = calls;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = (args.find((a) => a && typeof a === 'object' && 'detail' in (a as object)) ?? {}) as { detail?: string };
      calls.dialogs.push(String(options.detail ?? ''));
      return { response: 1, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
    shell.openExternal = (async (url: string) => { calls.opened.push(url); }) as typeof shell.openExternal;
  });

  // Inject links the way rendered content could contain them.
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.id = 'e2e-links';
    box.innerHTML = [
      '<a id="l-https" href="https://example.test/">https</a>',
      '<a id="l-js" href="javascript:window.__pwned=true">js</a>',
      '<a id="l-file" href="file:///etc/hosts">file</a>',
      '<a id="l-blank" href="https://example.test/blank" target="_blank" rel="noopener">blank</a>',
    ].join(' ');
    document.body.appendChild(box);
  });

  for (const id of ['l-https', 'l-js', 'l-file', 'l-blank']) {
    // A script click: Playwright's own click waits for the navigation it started, and a blocked navigation never finishes.
    // The click is still a real user-style click event on the link, so the app's navigation guards run.
    await page.evaluate((linkId) => (document.getElementById(linkId) as HTMLAnchorElement).click(), id);
    await expect.poll(() => app.windows().length, { message: `window count after ${id}` }).toBe(1);
  }
  await page.waitForTimeout(300); // time for any unwanted navigation to happen before asserting that it did not

  expect(page.url(), mainErrors.join('\n')).toBe(before);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
  const calls = await app.evaluate(() => (globalThis as unknown as { __linkCalls: { dialogs: string[]; opened: string[] } }).__linkCalls);
  expect(calls.opened, 'nothing is opened without the user confirming').toEqual([]);
  // https links ask first and show the full address; javascript: and file: never even ask.
  expect(calls.dialogs.every((d) => /^What: /.test(d) && d.includes('Address: https://example.test/'))).toBe(true);
  expect(calls.dialogs.length).toBeGreaterThan(0);
});
