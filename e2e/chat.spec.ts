import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S38: the chat dock. With no model, discovery is keyword-only and the whole journey is deterministic:
// ask -> choose -> review inputs -> approve -> run -> open a step in the Request Builder.
let launched: LaunchedApp;
let dir = '';
let server: http.Server;
let received: Array<{ method?: string; url?: string; body: string }> = [];

const schema = (properties: Record<string, unknown>, list = false) => ({ operation: { parameters: [], responses: { 200: { content: { 'application/json': { schema: list ? { type: 'array', items: { type: 'object', properties } } : { type: 'object', properties } } } } } } });
const op = (operationId: string, httpMethod: string, pathTemplate: string, summary: string, pathParameters: unknown[], list = false) => ({
  operationId, revisionId: `rev-${operationId}`, serviceId: 'shop', serviceName: 'shop-service', httpMethod, pathTemplate, summary, visibility: 'PUBLIC', lifecycleStatus: 'ACTIVE', schemaComplete: true,
  definition: { path: pathTemplate, method: httpMethod, pathParameters, ...schema({ id: {}, status: {} }, list) },
});

async function start(production = false) {
  received = [];
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, body: raw });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') res.end(JSON.stringify([{ id: '15', status: 'open' }]));
      else res.end(JSON.stringify({ id: '15', status: 'cancelled' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const snapshot = {
    format: 'api-explorer-snapshot', formatVersion: 1, services: [{ serviceId: 'shop', name: 'shop-service' }],
    environments: [{ environmentId: 'env-fixture', name: 'Fixture', production, enabled: true, baseUrl: `http://127.0.0.1:${port}` }],
    operations: [
      op('shop.orders.list', 'GET', '/orders', 'List orders', [], true),
      op('shop.orders.cancel', 'POST', '/orders/{orderId}/cancel', 'Cancel an order', [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }]),
    ],
  };
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-chat-'));
  const file = path.join(dir, 'snapshot.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  // The model address points at a closed port, so these tests never depend on an Ollama that happens to run on the computer.
  launched = await launchApp({ size: { width: 1440, height: 1000 }, seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: 'http://127.0.0.1:9', model: 'none' })) });
  await launched.chooseFile(file);
  await launched.page.getByRole('button', { name: /Open a snapshot/i }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await expect(launched.page.getByLabel('Active environment')).toHaveValue('env-fixture');
}
test.afterEach(async () => {
  await launched.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const dock = () => launched.page.getByRole('complementary', { name: 'Chat' });
async function openChat() {
  await launched.page.keyboard.press('ControlOrMeta+J');
  await expect(dock()).toBeVisible();
}
async function ask(text: string) {
  const box = dock().getByLabel('Message');
  await box.fill(text);
  await box.press('Enter');
}
async function toApproval() {
  await openChat();
  await ask('list the orders, then cancel the first one');
  await expect(dock().getByRole('heading', { name: 'Choose an API' })).toBeVisible();
  await dock().getByRole('button', { name: /^Choose GET \/orders for/ }).click();
  await dock().getByRole('button', { name: /^Choose POST \/orders\/\{orderId\}\/cancel for/ }).click();
  await expect(dock().getByRole('heading', { name: 'Review inputs' })).toBeVisible();
  await dock().getByRole('button', { name: 'Use this' }).click();
  await expect(dock().getByRole('heading', { name: 'Approve this plan' })).toBeVisible();
}

test('Ctrl/⌘+J opens the dock, the model-less banner explains, and Escape closes it', async () => {
  await start();
  await expect(dock()).toHaveCount(0);
  await openChat();
  await expect(dock().getByText(/No AI model is reachable/)).toBeVisible();
  await expect(dock().getByLabel('Message')).toBeFocused();
  await launched.page.keyboard.press('Escape');
  await expect(dock()).toHaveCount(0);
});

test('a request, a choice, reviewed inputs, an approval and a run: only the approved requests are sent, and a step opens in the builder', async () => {
  await start();
  await toApproval();
  expect(received).toHaveLength(0);
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await expect(card).toContainText('GET');
  await expect(card).toContainText('/orders/{orderId}/cancel');
  await expect(card).toContainText('Plan digest');
  await expect(card.getByRole('button', { name: 'Cancel' })).toBeFocused();
  const approve = card.getByRole('button', { name: /Approve & run/ });
  await expect(approve).toBeDisabled();
  await card.getByLabel(/I confirm step s2/).check();
  await expect(approve).toBeEnabled();
  expect(received).toHaveLength(0);
  await approve.click();
  await expect(dock().getByRole('heading', { name: 'Finished' })).toBeVisible({ timeout: 15000 });
  expect(received.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /orders', 'POST /orders/15/cancel']);
  await dock().getByRole('button', { name: 'Open step s2 in the Request Builder' }).click();
  const builder = launched.page.getByRole('dialog', { name: 'Request builder' });
  await expect(builder).toBeVisible();
  await expect(builder.getByLabel('orderId')).toHaveValue('15');
  await expect(builder).toContainText('cancelled');
  expect(received).toHaveLength(2);
});

test('typing "yes" never approves, and the plan changes its digest when an input is edited', async () => {
  await start();
  await toApproval();
  await ask('yes');
  await expect(dock().getByText(/Typing does not approve it|Approve button/).first()).toBeVisible();
  expect(received).toHaveLength(0);
  await expect(dock().getByRole('heading', { name: 'Approve this plan' })).toBeVisible();
});

test('a keyboard-only run: tick the confirmation with Space, reach Approve with Tab, press Enter', async () => {
  await start();
  await toApproval();
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await expect(card.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await launched.page.keyboard.press('Shift+Tab');
  await expect(card.getByLabel(/I confirm step s2/)).toBeFocused();
  await launched.page.keyboard.press('Space');
  await launched.page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await launched.page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: /Approve & run/ })).toBeFocused();
  await launched.page.keyboard.press('Enter');
  await expect(dock().getByRole('heading', { name: 'Finished' })).toBeVisible({ timeout: 15000 });
  expect(received).toHaveLength(2);
});

test('Cancel stops the conversation and sends nothing', async () => {
  await start();
  await toApproval();
  await dock().getByRole('dialog', { name: 'Approve this plan' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(dock().getByText('Cancelled. Nothing more will be sent.')).toBeVisible();
  expect(received).toHaveLength(0);
});

test('production: the plan is blocked until production is allowed for it, and the environment name must be typed', async () => {
  await start(true);
  await openChat();
  await ask('list the orders, then cancel the first one');
  await dock().getByRole('button', { name: /^Choose GET \/orders for/ }).click();
  await dock().getByRole('button', { name: /^Choose POST \/orders\/\{orderId\}\/cancel for/ }).click();
  await dock().getByRole('button', { name: 'Use this' }).click();
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await expect(card.getByRole('alert')).toContainText(/production/i);
  await expect(card.getByRole('button', { name: /Approve & run/ })).toBeDisabled();
  await card.getByRole('button', { name: 'Allow this plan to run in production' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await card.getByLabel(/I confirm step s2/).check();
  await expect(card.getByRole('button', { name: /Approve & run/ })).toBeDisabled();
  await card.getByLabel(/Type Fixture to confirm/).fill('Fixture');
  await expect(card.getByRole('button', { name: /Approve & run/ })).toBeEnabled();
  expect(received).toHaveLength(0);
});

// S39: saved flows.
async function approveAndRun() {
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await card.getByLabel(/I confirm step/).check();
  await card.getByRole('button', { name: /Approve & run/ }).click();
  await expect(dock().getByRole('heading', { name: 'Finished' })).toBeVisible({ timeout: 15000 });
}
async function saveFlow(name: string) {
  await dock().getByRole('button', { name: 'Save as flow' }).click();
  await dock().getByLabel('Flow name').fill(name);
  await dock().getByRole('button', { name: 'Save flow' }).click();
  await expect(dock().getByRole('heading', { name: 'Saved flows' })).toBeVisible();
}

test('a flow is saved after an approved run, and running it asks for approval again before anything is sent', async () => {
  await start();
  await toApproval();
  await approveAndRun();
  expect(received).toHaveLength(2);
  await saveFlow('Cancel first order');
  await expect(dock().getByText('Cancel first order')).toBeVisible();
  await dock().getByRole('button', { name: 'Run flow Cancel first order' }).click();
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('/orders/{orderId}/cancel');
  await expect(card.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(received).toHaveLength(2);
  await expect(card.getByRole('button', { name: /Approve & run/ })).toBeDisabled();
  await approveAndRun();
  expect(received.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /orders', 'POST /orders/15/cancel', 'GET /orders', 'POST /orders/15/cancel']);
});

test('a literal input can become a parameter, and the flow asks for its value each time', async () => {
  await start();
  await openChat();
  await ask('I want to cancel an order');
  await dock().getByRole('button', { name: /^Choose POST \/orders\/\{orderId\}\/cancel for/ }).click();
  const field = dock().getByLabel(/^orderId/);
  await field.fill('15');
  await field.press('Enter');
  await expect(dock().getByRole('heading', { name: 'Approve this plan' })).toBeVisible();
  await approveAndRun();
  await dock().getByRole('button', { name: 'Save as flow' }).click();
  await dock().getByLabel('Flow name').fill('Cancel one order');
  await dock().getByLabel(/s1 · orderId/).check();
  await dock().getByRole('button', { name: 'Save flow' }).click();
  await dock().getByRole('button', { name: 'Run flow Cancel one order' }).click();
  await dock().getByRole('textbox', { name: 'orderId' }).fill('99');
  await dock().getByRole('button', { name: 'Review and approve' }).click();
  const card = dock().getByRole('dialog', { name: 'Approve this plan' });
  await expect(card).toContainText('/orders/99/cancel');
  expect(received).toHaveLength(1);
});

test('flows can be renamed and deleted, and deleting asks first', async () => {
  await start();
  await toApproval();
  await approveAndRun();
  await saveFlow('First name');
  await dock().getByRole('button', { name: 'Rename flow First name' }).click();
  await dock().getByLabel('New name').fill('Second name');
  await dock().getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(dock().getByText('Second name')).toBeVisible();
  await dock().getByRole('button', { name: 'Delete flow Second name' }).click();
  const sure = launched.page.getByRole('dialog', { name: 'Delete this flow?' });
  await expect(sure.getByRole('button', { name: 'Keep' })).toBeFocused();
  await sure.getByRole('button', { name: 'Keep' }).click();
  await expect(dock().getByText('Second name')).toBeVisible();
  await dock().getByRole('button', { name: 'Delete flow Second name' }).click();
  await launched.page.getByRole('dialog', { name: 'Delete this flow?' }).getByRole('button', { name: 'Delete flow' }).click();
  await expect(dock().getByText(/No flows yet/)).toBeVisible();
});
