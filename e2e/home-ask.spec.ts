import { test, expect } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S40: the Home ask bar and the whole-window drop. It detects and previews; every action is a button; nothing leaves the computer.
let launched: LaunchedApp;
let requests: string[] = [];

test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1280, height: 900 } });
  requests = [];
  launched.page.on('request', (request) => { if (/^https?:/i.test(request.url())) requests.push(request.url()); });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

const box = () => launched.page.getByRole('textbox', { name: 'Ask Reqzen, or paste anything' });
const status = () => launched.page.locator('.ask-result');

test('the ask bar is on Home with a label, a hint and a Choose a file button, and typing causes no network requests', async () => {
  await expect(box()).toBeVisible();
  await expect(launched.page.getByRole('button', { name: 'Choose a file…' })).toBeVisible();
  await box().fill('list the orders for customer 15');
  await expect(status()).toContainText('Detected');
  await expect(launched.page.getByRole('button', { name: 'Ask Reqzen' })).toBeEnabled();
  expect(requests).toEqual([]);
});

test('a question goes to the chat box for review and is not sent', async () => {
  await box().fill('list the orders for customer 15');
  await launched.page.getByRole('button', { name: 'Ask Reqzen' }).click();
  const dock = launched.page.getByRole('complementary', { name: 'Chat' });
  await expect(dock).toBeVisible();
  await expect(dock.getByLabel('Message')).toHaveValue('list the orders for customer 15');
  await expect(dock.locator('.chat-message')).toHaveCount(0);
  await expect(box()).toHaveValue('');
});

test('a pasted curl command shows a masked preview and opens in the request editor', async () => {
  const authorization = ['Authorization:', 'Bearer', 'ask-preview-secret'].join(' ');
  const command = ['curl -X POST https://api.example.com/items -H', `'${authorization}'`, `-d '{"a":1}'`].join(' ');
  await box().fill(command);
  const card = launched.page.locator('.ask-card');
  await expect(card).toContainText('curl command');
  await expect(card).toContainText('POST https://api.example.com/items');
  await expect(card).not.toContainText('ask-preview-secret');
  await launched.page.getByRole('button', { name: 'Open in request editor' }).click();
  const dialog = launched.page.getByRole('dialog', { name: 'New request' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Curl command')).toHaveValue(command);
  expect(requests).toEqual([]);
});

test('a bare owner/name asks "Did you mean" and the button stays off until one is chosen', async () => {
  await box().fill('acme/shop');
  await expect(launched.page.getByText('Did you mean…')).toBeVisible();
  await expect(launched.page.locator('.ask-actions').getByRole('button', { name: 'Scan from GitHub' })).toBeDisabled();
  await launched.page.getByRole('radio', { name: 'Git repository' }).check();
  const action = launched.page.locator('.ask-actions').getByRole('button', { name: 'Scan from GitHub' });
  await expect(action).toBeEnabled();
  await action.click();
  await expect(launched.page.getByRole('textbox', { name: 'Repository', exact: true })).toHaveValue('https://github.com/acme/shop');
});

test('a dropped file shows the whole-window overlay, then a preview; unsupported kinds say they are not importable yet', async () => {
  await launched.page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify({ openapi: '3.0.0', info: { title: 'Shop', version: '1' }, paths: { '/items': {} } })], 'shop.json', { type: 'application/json' }));
    (window as unknown as { __drop: DataTransfer }).__drop = data;
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(launched.page.locator('.drop-overlay')).toBeVisible();
  await launched.page.evaluate(() => {
    const data = (window as unknown as { __drop: DataTransfer }).__drop;
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(launched.page.locator('.drop-overlay')).toHaveCount(0);
  const card = launched.page.locator('.ask-card');
  await expect(card).toContainText('OpenAPI');
  await expect(card).toContainText('shop.json');
  await expect(card).toContainText('1 path');
  await expect(card).toContainText('Importing this kind of file is not available yet');
  await expect(card.getByRole('button', { name: 'Import OpenAPI file' })).toBeDisabled();
  expect(requests).toEqual([]);
});

test('Clear empties the bar and removes the preview', async () => {
  await box().fill('hello there');
  await expect(status()).toContainText('Detected');
  await launched.page.getByRole('button', { name: 'Clear' }).click();
  await expect(box()).toHaveValue('');
  await expect(launched.page.locator('.ask-card')).toHaveCount(0);
});
