import { test, expect } from '@playwright/test';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// A Spring Boot service whose controller class path holds a ${version} setting and whose media type holds a ";" was
// reported as "No supported API projects with endpoints were found". It must be listed, and its paths must use the
// value from application.yml.
const alerts = path.resolve(__dirname, '..', 'test', 'fixtures', 'spring-placeholder-sample');
let launched: LaunchedApp;
test.afterEach(async () => { await launched.close(); });

test('a Spring Boot project with a ${version} class path is listed, scanned, and its paths use the setting', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await launched.chooseFolder(alerts);
  await page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible();
  const row = page.locator('.project-select-row', { hasText: 'alerts-service' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Spring Boot');
  await expect(row).toContainText('4 APIs');
  await page.getByRole('button', { name: /^Scan 1 project$/ }).click();
  await expect(page.locator('.operation-row')).toHaveCount(4);
  await expect(page.locator('.operation-row', { hasText: '/alerts-service/v1/alerts/process' })).toHaveCount(1);
  await expect(page.locator('.operation-row', { hasText: '/health/ping' })).toHaveCount(1);
});
