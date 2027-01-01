import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '..', '..');

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userData: string;
  /** Makes the next "open file" dialog return this file, so tests never wait on a native dialog. */
  chooseFile(file: string): Promise<void>;
  /** Makes the next "choose folder" dialog return this folder. */
  chooseFolder(folder: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Starts the real app with a temporary profile (REQZEN_USER_DATA) so it never touches real data.
 * The renderer must be built first (`npm run build`). Pass `size` to fix the window for screenshots.
 */
export async function launchApp({ size, env, seed, args, userData: existing }: { size?: { width: number; height: number }; env?: Record<string, string>; seed?: (userData: string) => void; args?: string[]; /** Start again on a profile an earlier launch used, for restart and crash tests. */ userData?: string } = {}): Promise<LaunchedApp> {
  const userData = existing ?? fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-'));
  // Optional: write files into the temporary profile before the app starts (for example saved token types).
  seed?.(userData);
  const app = await electron.launch({
    args: [repoRoot, ...(args ?? [])],
    // Project discovery looks in the usual code folders of the home folder; tests point it at an empty place unless a spec says otherwise.
    env: { ...process.env, REQZEN_DISCOVERY_HOME: path.join(userData, 'no-home'), REQZEN_MATERIAL: 'none', ...env, REQZEN_USER_DATA: userData, ELECTRON_ENABLE_LOGGING: '0' } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  // Screenshots must not depend on the computer's "Show scroll bars" setting (an attached mouse switches macOS from overlay
  // to always-visible scroll bars, which narrows the page by 15 pixels). Hide the bars the same way on every machine.
  await app.evaluate(({ BrowserWindow }, css) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const apply = () => { void contents.insertCSS(css); };
    contents.on('did-finish-load', apply);
    apply();
  }, '*::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }');
  if (size) {
    await app.evaluate(({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(s.width, s.height);
    }, size);
    // The operating system may keep a window smaller than asked (a 1080-pixel window does not fit under the macOS menu bar,
    // and the result changes with the Dock). Fix the page size itself so screenshots always have exactly the requested size.
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: false });
    await page.waitForTimeout(200); // let the layout settle after the resize; the only fixed wait, used for screenshots
  }
  return {
    app, page, userData,
    async chooseFile(file) {
      await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as typeof dialog.showOpenDialog; }, file);
    },
    async chooseFolder(folder) {
      await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as typeof dialog.showOpenDialog; }, folder);
    },
    async close(options: { preserveUserData?: boolean } = {}) {
      await app.close().catch(() => undefined);
      if (!options.preserveUserData) fs.rmSync(userData, { recursive: true, force: true });
    },
  };
}
