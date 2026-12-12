import { defineConfig } from '@playwright/test';
import path from 'node:path';

// One worker and no retries locally: the app is a real Electron window and each test uses its own temporary profile.
export default defineConfig({
  testDir: __dirname,
  testMatch: /.*\.spec\.ts$/,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
    // Screenshots are compared per operating system (see e2e/README.md); a small tolerance absorbs font anti-aliasing.
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled' },
  },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: path.join(__dirname, 'report') }]] : [['list']],
  outputDir: path.join(__dirname, 'results'),
  snapshotPathTemplate: '{testDir}/baselines/{platform}/{testFilePath}/{arg}{ext}',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
