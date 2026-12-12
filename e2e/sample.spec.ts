import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { openOperation } from './helpers/journey';

// S41: the sample workspace. A fresh profile reaches a successful call without a project, an account or the network.
let launched: LaunchedApp;
const nonLoopback: string[] = [];

test.beforeEach(async () => {
  // The model address points at a closed port, so the chat step never depends on an Ollama that happens to run on the computer.
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: 'http://127.0.0.1:9', model: 'none' })) });
  nonLoopback.length = 0;
  launched.page.on('request', (request) => { if (/^https?:/i.test(request.url()) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(request.url())) nonLoopback.push(request.url()); });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

const tour = () => launched.page.getByRole('complementary', { name: 'Sample tour' });
const status = () => launched.page.locator('.response-status').first();
const body = () => launched.page.locator('.response-body').first();

async function openSample() {
  await launched.page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
}
async function sendHealth() {
  await openOperation(launched.page, '/health');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(status()).toContainText('200');
}

test('a fresh profile reaches a successful call from the sample in under 60 seconds, with no outside network', async () => {
  const started = Date.now();
  await expect(launched.page.getByText('Continue where you left off')).toHaveCount(0);
  await openSample();
  expect(await launched.page.locator('.operation-row').count()).toBeGreaterThanOrEqual(9);
  await sendHealth();
  await expect(body()).toContainText('"service": "shop-service"');
  await expect(body()).toContainText('"environment": "local"');
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect(tour()).toContainText('2 of 5');
  expect(nonLoopback).toEqual([]);
});

test('the tour is completed by real events: staging environment, a chat message and a saved API', async () => {
  await openSample();
  await expect(tour()).toContainText('0 of 5');
  await sendHealth();
  await expect(tour()).toContainText('2 of 5');
  await launched.page.getByRole('button', { name: 'Close request' }).click();

  // Changing the environment is the third step; the same call now answers as staging.
  await launched.page.getByRole('combobox', { name: 'Active environment' }).first().selectOption({ label: 'Sample (staging)' });
  await expect(tour()).toContainText('3 of 5');
  await openOperation(launched.page, '/health');
  // Opening an API that was already sent restores that request, including its environment, so pick staging in the request too.
  await launched.page.getByRole('dialog', { name: 'Request builder' }).getByRole('combobox', { name: 'Environment', exact: true }).selectOption({ label: 'Sample (staging)' });
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(body()).toContainText('"environment": "staging"');

  // Saving an API to the Library is the fourth.
  await launched.page.getByRole('button', { name: 'Add to Favorites' }).click();
  await expect(tour()).toContainText('4 of 5');
  await launched.page.getByRole('button', { name: 'Close request' }).click();

  // Asking the chat a question is the last.
  await launched.page.keyboard.press('ControlOrMeta+J');
  const dock = launched.page.getByRole('complementary', { name: 'Chat' });
  await expect(dock).toBeVisible();
  await dock.getByLabel('Message').fill('list the items');
  await dock.getByLabel('Message').press('Enter');
  await expect(tour()).toContainText('5 of 5');
  await expect(tour()).toContainText('You have been through the tour');
});

test('an error response does not complete the Send step, and the tour can be hidden and shown again', async () => {
  await openSample();
  await openOperation(launched.page, '/shop/v1/items/{itemId}', 'GET');
  await launched.page.getByRole('dialog', { name: 'Request builder' }).getByRole('textbox', { name: /^itemId/ }).fill('does-not-exist');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(status()).toContainText('404');
  await expect(tour()).toContainText('1 of 5');
  await launched.page.getByRole('button', { name: 'Close request' }).click();
  await tour().getByRole('button', { name: 'Hide tour' }).click();
  await expect(tour()).toHaveCount(0);
  await launched.page.getByRole('button', { name: 'Show tour' }).click();
  await expect(tour()).toContainText('1 of 5');
});

test('Remove sample takes the workspace and the tour away and Home offers the sample again', async () => {
  await openSample();
  await tour().getByRole('button', { name: 'Remove sample' }).click();
  await expect(launched.page.getByRole('button', { name: 'Open the sample (30 s)' })).toBeVisible();
  await expect(tour()).toHaveCount(0);
  await expect(launched.page.getByText('Continue where you left off')).toHaveCount(0);
  await expect(launched.page.getByRole('button', { name: 'Remove sample' })).toHaveCount(0);
});

test('with the sample in the workspace Home offers to continue or remove it', async () => {
  await openSample();
  await launched.page.getByRole('button', { name: 'Home' }).first().click();
  await expect(launched.page.getByRole('button', { name: 'Continue with the sample' })).toBeVisible();
  await expect(launched.page.getByRole('button', { name: 'Remove sample' })).toBeVisible();
  await launched.page.getByRole('button', { name: 'Continue with the sample' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
});
