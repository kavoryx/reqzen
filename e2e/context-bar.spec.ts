import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog, openOperation } from './helpers/journey';

// S19: one context bar (project · environment · token state) and a token popover that guards environment mismatches.
let launched: LaunchedApp;
let workspace: Workspace;
test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({
    size: { width: 1440, height: 900 },
    // A token type that is only valid for an environment that does not exist here, so the active one is a mismatch.
    seed: (userData) => fs.writeFileSync(path.join(userData, 'token-sources.json'), JSON.stringify({
      version: 3,
      types: [{ id: 'tt:e2e-bound', name: 'Bound token', mode: 'request', url: 'https://auth.example.test/token', method: 'POST', environmentIds: ['env-elsewhere'] }],
    })),
  });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => { await launched.close(); await workspace.stop(); });

const pill = (page: LaunchedApp['page']) => page.locator('.context-bar .token-chip');
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

test('the bar shows project, environment and token state; the popover masks the token and shows expiry', async () => {
  const { page } = launched;
  const bar = page.getByRole('group', { name: 'Workspace context' });
  await expect(bar).toContainText('fixture-snapshot');
  await expect(bar.getByRole('combobox', { name: 'Active environment' })).toBeVisible();
  await expect(pill(page)).toHaveText(/Access token/);
  await pill(page).click();
  const popover = page.getByRole('dialog', { name: 'Access token' });
  await expect(popover).toBeVisible();
  const field = popover.locator('input[type="password"]');
  await expect(field).toBeVisible();
  await field.fill('opaque-fake-token');
  await expect(popover).toContainText('Expiry unknown');
  await expect(pill(page)).toContainText('Access token ready');
  const jwt = `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 10 * 60 })}.sig`;
  await field.fill(jwt);
  await expect(pill(page)).toContainText(/Ready · (9|10) min/);
  await field.fill(`${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) - 60 })}.sig`);
  await expect(pill(page)).toContainText('Expired');
  // The value is never rendered as text, only in the password field.
  await expect(page.locator('body')).not.toContainText(jwt);
});

test('Escape closes the popover and returns focus to the token state', async () => {
  const { page } = launched;
  await pill(page).click();
  await expect(page.getByRole('dialog', { name: 'Access token' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Access token' })).toHaveCount(0);
  await expect(pill(page)).toBeFocused();
});

test('a token type bound to another environment warns, and sending asks first, naming both', async () => {
  const { page } = launched;
  await pill(page).click();
  const popover = page.getByRole('dialog', { name: 'Access token' });
  await popover.getByLabel('Token type').selectOption({ label: 'Bound token' });
  await expect(popover.getByRole('alert')).toContainText('Bound token');
  await expect(popover.getByRole('alert')).toContainText('Fixture');
  await page.keyboard.press('Escape');
  await openOperation(page, '/gateway/health');
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.locator('input[type="password"]').first().fill('fake-e2e-token');
  await page.getByRole('button', { name: /^Send/ }).click();
  const prompt = page.getByRole('dialog', { name: 'Use this token type here?' });
  await expect(prompt).toContainText('Bound token');
  await expect(prompt).toContainText('Fixture');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  expect(workspace.rest.requests.length).toBe(0);
  // Using it anyway lets the request continue (the plain-HTTP confirmation comes next, as in the smoke test).
  await page.getByRole('button', { name: /^Send/ }).click();
  await page.getByRole('dialog', { name: 'Use this token type here?' }).getByRole('button', { name: 'Use anyway' }).click();
  await page.getByRole('button', { name: 'Send over HTTP' }).click();
  await expect(page.locator('.response-status').first()).toContainText('200');
  expect(workspace.rest.requests.length).toBe(1);
});
