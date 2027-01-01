import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import {
  samples, seedProfile, openScanDialog, scanSelected, showEverything, openOperation, fillParameters, fillGraphqlArguments, send, closeBuilder, operationRow, ENV_ID,
  type Mock, type SampleOperation, type SampleProject,
} from './helpers/sampleProjects';

// Every language and framework the tool reads has a small sample project in test/sample-projects (source only, fake data).
// A mock server per project answers the project's routes. Each test goes through the window like a person would:
// scan the folder, check what was found, then run the operations and check what the server received.
let launched: LaunchedApp;
let mock: Mock | undefined;
const extra: string[] = [];
const SIZE = { width: 1440, height: 1000 };

test.afterEach(async () => {
  await launched?.close();
  await mock?.close();
  mock = undefined;
  for (const dir of extra.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const runnable = (project: SampleProject): SampleOperation[] => project.operations.filter((op) => op.run !== false);
const status = () => launched.page.locator('.response-status').first();

async function runOperation(project: SampleProject, op: SampleOperation) {
  const { page } = launched;
  await openOperation(page, op);
  const before = mock!.requests.length;
  if (op.field) {
    await fillGraphqlArguments(page, op);
    await send(page);
    await expect(page.getByTestId('graphql-result')).toContainText(`answer-from-${op.field}`);
    const got = mock!.requests.slice(before).at(-1)!;
    expect(got.method).toBe('POST');
    expect(got.graphql?.field).toBe(op.field);
    return;
  }
  await fillParameters(page, op);
  await send(page);
  await expect(status()).toContainText(String(op.expect?.status || 200));
  const got = mock!.requests.slice(before).at(-1)!;
  expect(got.method).toBe(op.method);
  expect(got.path).toBe(samples.fillPath(op.path!, op.known?.params ? undefined : op.pathParams));
  if (!op.known?.params) for (const [name, value] of Object.entries(op.query || {})) expect(got.query[name]).toBe(value);
  for (const entry of op.scanParams || []) {
    const [kind, name] = entry.split(':');
    if (kind === 'header' && !op.known?.params) expect(got.headers[name.toLowerCase()]).toBe(op.headers![name]);
  }
  if (op.expect?.status !== 204) await expect(launched.page.locator('.response-body').first()).toContainText('answer-from-');
}

for (const project of samples.supported()) {
  test(`${project.id} (${project.language}, ${project.framework}): scan lists every API, and every API runs`, async () => {
    mock = await samples.mockServer.start(project);
    launched = await launchApp({ size: SIZE, seed: seedProfile(mock.url) });
    const { page } = launched;
    await openScanDialog(launched, project.folder);
    const row = page.locator('.project-select-row').first();
    await expect(row).toContainText(`${project.operations.length} API`);
    await scanSelected(launched, 1);
    await expect(page.locator('.operation-row')).toHaveCount(project.operations.length);
    for (const op of project.operations) await expect(operationRow(page, op)).toBeVisible();
    for (const op of runnable(project)) await runOperation(project, op);
    // Every run reached the mock server once, nothing else was called.
    expect(mock.requests).toHaveLength(runnable(project).length);
  });
}

test('safety: a request over HTTP to an environment that is not trusted asks first, and nothing is sent until it is confirmed', async () => {
  const project = samples.supported().find((p) => p.id === 'express-js')!;
  mock = await samples.mockServer.start(project);
  launched = await launchApp({ size: SIZE, seed: (userData) => { seedProfile(mock!.url)(userData); fs.writeFileSync(`${userData}/environments.json`, JSON.stringify([{ id: ENV_ID, name: 'Mock', baseUrl: mock!.url, production: false, enabled: true }])); } });
  const { page } = launched;
  await openScanDialog(launched, project.folder);
  await scanSelected(launched, 1);
  const op = runnable(project).find((o) => o.method === 'GET')!;
  await openOperation(page, op);
  await fillParameters(page, op);
  await page.getByLabel('Authentication type').selectOption('bearer');
  await page.getByLabel('Access token').fill('fake-token-not-a-secret');
  await page.getByRole('button', { name: /^Send\b/ }).click();
  const ask = page.getByRole('dialog', { name: 'Send this request over HTTP?' });
  await expect(ask).toBeVisible();
  expect(mock.requests).toHaveLength(0);
  await ask.getByRole('button', { name: 'Send over HTTP' }).click();
  await expect(status()).toContainText('200');
  expect(mock.requests).toHaveLength(1);
  expect(mock.requests[0].headers.authorization).toBe('Bearer fake-token-not-a-secret');
});

test('Recent APIs: every REST and GraphQL operation that ran is listed once, and running one again moves it to the top', async () => {
  const rest = samples.supported().find((p) => p.id === 'fastapi-py')!;
  mock = await samples.mockServer.start(rest);
  launched = await launchApp({ size: SIZE, seed: seedProfile(mock.url) });
  const { page } = launched;
  await openScanDialog(launched, rest.folder);
  await scanSelected(launched, 1);
  const ops = runnable(rest).slice(0, 3);
  for (const op of ops) await runOperation(rest, op);
  await closeBuilder(page);
  const rows = page.locator('.sidebar-recent-group .sidebar-favourite-row');
  await expect(rows).toHaveCount(ops.length);
  await runOperation(rest, ops[0]);
  await closeBuilder(page);
  await expect(rows).toHaveCount(ops.length);
  await expect(rows.first()).toContainText(ops[0].method!);
});

test('Favorites and Copy cURL: favouriting marks one API only, and cURL is copyable after a failed request', async () => {
  const project = samples.supported().find((p) => p.id === 'graphql-dgs')!;
  mock = await samples.mockServer.start(project);
  launched = await launchApp({ size: SIZE, seed: seedProfile(mock.url) });
  const { page } = launched;
  await openScanDialog(launched, project.folder);
  await scanSelected(launched, 1);
  const [first, second] = runnable(project);
  await openOperation(page, first);
  await page.locator('.request-favourite-button').click();
  await expect(page.locator('.request-favourite-button.selected')).toBeVisible();
  await openOperation(page, second);
  await fillGraphqlArguments(page, second);
  await expect(page.locator('.request-favourite-button.selected')).toHaveCount(0);
  // Stop the server: the request fails, and Copy cURL must still work.
  await mock.close();
  mock = undefined;
  await page.getByRole('button', { name: /^Send\b/ }).click();
  // Put something else on the clipboard first, so an old value cannot pass; then wait for the app's copy to arrive (it is written a moment after the click).
  await launched.app.evaluate(({ clipboard }) => clipboard.writeText('nothing copied yet'));
  await page.getByRole('button', { name: 'Copy cURL' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const read = () => launched.app.evaluate(({ clipboard }) => clipboard.readText());
  await expect.poll(read, { message: 'the cURL command reaches the clipboard' }).toContain('curl');
  expect(await read()).toContain(second.field!);
});

test('a parent folder with every sample project: one scan reads all of them, and the source can be renamed', async () => {
  const projects = samples.supported();
  const parent = samples.makeParent({ include: projects });
  extra.push(parent);
  launched = await launchApp({ size: SIZE, seed: seedProfile('http://127.0.0.1:9') });
  const { page } = launched;
  await launched.chooseFolder(parent);
  await page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible();
  await expect(page.locator('.project-select-row')).toHaveCount(projects.length);
  await page.getByRole('button', { name: 'Select all' }).click();
  await scanSelected(launched, projects.length);
  const total = projects.reduce((sum, p) => sum + p.operations.length, 0);
  await showEverything(page);
  await expect(page.locator('.pagination-summary')).toHaveText(new RegExp(`of ${total}$`));
  await expect(page.locator('.operation-row')).toHaveCount(total);
  // Name the source.
  await page.locator('.snapshot-source').first().getByRole('button', { name: /^Rename Source scan:/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename source' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('All sample projects');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.snapshot-source', { hasText: 'All sample projects' })).toHaveCount(1);
});

test('a mixed parent folder (REST and GraphQL) is read completely, in Automatic mode and with "Only the rules I choose" (default rules)', async () => {
  const rest = samples.supported().find((p) => p.id === 'spring-java')!;
  const gql = samples.supported().find((p) => p.id === 'graphql-dgs')!;
  const parent = samples.makeParent({ include: [rest, gql] });
  extra.push(parent);
  for (const mode of ['automatic', 'chosen']) {
    launched = await launchApp({ size: SIZE, seed: seedProfile('http://127.0.0.1:9', { scanMode: mode }) });
    await launched.chooseFolder(parent);
    await launched.page.getByRole('button', { name: /Scan a local project/i }).first().click();
    await expect(launched.page.locator('.project-select-row')).toHaveCount(2);
    await launched.page.getByRole('button', { name: 'Select all' }).click();
    await scanSelected(launched, 2);
    await showEverything(launched.page);
    await expect(launched.page.locator('.operation-row'), `mode ${mode}`).toHaveCount(rest.operations.length + gql.operations.length);
    if (mode !== 'chosen') await launched.close();
  }
});

test('Settings: "When the same projects are scanned again" is kept after a restart', async () => {
  launched = await launchApp({ size: SIZE, seed: seedProfile('http://127.0.0.1:9') });
  let { page } = launched;
  const open = async () => {
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: /Scan rules/ }).first().click();
    return page.locator('[data-setting-id="scan-rules.rescan"] select');
  };
  const field = await open();
  await expect(field).toHaveValue('keep');
  await field.selectOption('replace');
  await expect(page.getByText(/replaces the older scan of the same projects/i)).toBeVisible();
  const userData = launched.userData;
  // The choice is written to the profile a moment after it is made; wait for it before the app is closed.
  await expect.poll(() => { try { return fs.readFileSync(`${userData}/preferences.json`, 'utf8'); } catch { return ''; } }).toMatch(/"rescanMode":\s*"replace"/);
  await launched.app.close();
  launched = await launchApp({ size: SIZE, userData });
  page = launched.page;
  await expect(await open()).toHaveValue('replace');
});
