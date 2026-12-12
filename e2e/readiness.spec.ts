import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog } from './helpers/journey';

// S46: the agent-readiness screen scores the catalog offline, proposes fixes as a diff that changes nothing until Accept, and exports
// llms.txt, tool definitions and an enriched OpenAPI file that pass their own checks.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1280, height: 900 }, env: { REQZEN_FLAGS: 'readiness=on' } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

const dialog = () => launched.page.getByRole('dialog', { name: 'Agent readiness' });
const overall = async () => Number((await dialog().getByLabel(/Overall score/).textContent()) || '0');

test('scores appear, a suggestion is only a proposal until Accept, the score rises, and Undo restores it', async () => {
  await launched.page.getByRole('button', { name: 'Agent readiness' }).click();
  await expect(dialog()).toBeVisible();
  const start = await overall();
  expect(start).toBeGreaterThan(0);
  expect(start).toBeLessThan(100);
  await dialog().getByRole('table').getByRole('button').first().click();
  await dialog().getByRole('button', { name: 'Suggest fixes' }).click();
  const card = dialog().getByRole('article', { name: 'Suggested change' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('not applied');
  expect(await overall()).toBe(start);
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(overall).toBeGreaterThan(start);
  await expect(dialog().getByText(/accepted suggestion is applied/)).toBeVisible();
  await dialog().getByRole('button', { name: 'Undo' }).click();
  await expect.poll(overall).toBe(start);
});

test('the three exports are built and checked', async () => {
  await launched.page.getByRole('button', { name: 'Agent readiness' }).click();
  for (const [label, file] of [['llms.txt', 'llms.txt'], ['Tool definitions (JSON)', 'tool-definitions.json'], ['Enriched OpenAPI', 'openapi.enriched.json']]) {
    await dialog().getByRole('button', { name: label }).click();
    await expect(launched.page.locator('.toast').filter({ hasText: `${file} is ready and passed its check` })).toBeVisible();
  }
});

test('without the flag there is no readiness button', async () => {
  const plain = await launchApp({ size: { width: 1280, height: 900 } });
  try {
    await openFixtureCatalog(plain, workspace);
    await expect(plain.page.getByRole('button', { name: 'Agent readiness' })).toHaveCount(0);
  } finally { await plain.close(); }
});
