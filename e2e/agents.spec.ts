import { test, expect, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { makeWorkspace, type Workspace } from './helpers/workspace';
import { openFixtureCatalog } from './helpers/journey';

// S43: an outside assistant talks to Reqzen over the loopback MCP listener. It can search and describe freely, but nothing is sent
// until the user approves the exact request in the Agents screen. The assistant here is this test, using Node's fetch.
let launched: LaunchedApp;
let workspace: Workspace;

test.beforeEach(async () => {
  workspace = await makeWorkspace();
  launched = await launchApp({ size: { width: 1280, height: 900 }, env: { REQZEN_FLAGS: 'mcp=on' } });
  await openFixtureCatalog(launched, workspace);
});
test.afterEach(async () => {
  await launched.close();
  await workspace.stop();
});

type Rpc = { result?: { content: Array<{ text: string }>; isError?: boolean; tools?: unknown[] }; error?: { code: number; message: string } };
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Agents' });

async function startSession(page: Page): Promise<{ url: string; secret: string }> {
  await page.getByRole('button', { name: /^Agents/ }).click();
  await dialog(page).getByRole('tab', { name: /^Profiles/ }).click();
  await dialog(page).getByRole('button', { name: 'New profile' }).click();
  await dialog(page).getByLabel('Name').fill('E2E assistant');
  await dialog(page).getByRole('button', { name: 'Save profile' }).click();
  await dialog(page).getByRole('button', { name: 'Start session' }).click();
  const snippet = dialog(page).getByRole('textbox', { name: 'Assistant configuration' });
  await expect(snippet).toBeVisible();
  const config = JSON.parse(await snippet.inputValue()) as { mcpServers: { reqzen: { env: { REQZEN_MCP_URL: string; REQZEN_MCP_SECRET: string } } } };
  return { url: config.mcpServers.reqzen.env.REQZEN_MCP_URL, secret: config.mcpServers.reqzen.env.REQZEN_MCP_SECRET };
}

async function rpc(url: string, secret: string | null, method: string, params?: unknown): Promise<{ status: number; body: Rpc }> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: response.status, body: (await response.json()) as Rpc };
}
const tool = async (url: string, secret: string, name: string, args: unknown) => {
  const reply = await rpc(url, secret, 'tools/call', { name, arguments: args });
  return JSON.parse(reply.body.result!.content[0].text) as Record<string, unknown> & { ok?: boolean; code?: string; status?: string; actionId?: string; results?: Array<{ operationId: string; changesData: boolean }>; environments?: Array<{ environmentId: string }> };
};

test('an assistant can search freely but nothing is sent until the user approves the exact request', async () => {
  const { page } = launched;
  const { url, secret } = await startSession(page);
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  const hits = () => workspace.rest.requests.length;

  // Who may talk: no secret and a wrong secret are refused.
  expect((await rpc(url, null, 'tools/list')).status).toBe(401);
  expect((await rpc(url, 'x'.repeat(43), 'tools/list')).body.error?.code).toBe(-32001);
  expect((await rpc(url, secret, 'tools/list')).body.result?.tools).toHaveLength(6);

  // Search, describe and list environments are free.
  const found = await tool(url, secret, 'search_catalog', { query: 'gateway health' });
  expect(found.results!.length).toBeGreaterThan(0);
  const read = found.results!.find((r) => !r.changesData)!;
  const envs = await tool(url, secret, 'list_environments', {});
  const environmentId = envs.environments![0].environmentId;
  expect((await tool(url, secret, 'describe_operation', { operationId: read.operationId })).ok).toBe(true);

  // The default profile is read-only: a request that changes data is refused outright.
  const write = (await tool(url, secret, 'search_catalog', { query: 'create' })).results!.find((r) => r.changesData);
  if (write) expect((await tool(url, secret, 'invoke', { operationId: write.operationId, environmentId, inputs: {} })).code).toMatch(/E_SCOPE|E_INPUT/);

  // invoke only queues. Nothing reached the service.
  const queued = await tool(url, secret, 'invoke', { operationId: read.operationId, environmentId });
  expect(queued.status).toBe('pending-approval');
  await page.waitForTimeout(500);
  expect(hits()).toBe(0);

  // The user sees the exact request in the app and approves it.
  await dialog(page).getByRole('tab', { name: /^Approvals/ }).click();
  const card = dialog(page).getByRole('article').first();
  await expect(card).toContainText(read.operationId);
  await expect(card.getByLabel('Exact request')).toContainText(/GET http:\/\/127\.0\.0\.1:\d+/);
  await card.getByRole('button', { name: 'Approve and run' }).click();
  await expect.poll(hits).toBe(1);
  await expect.poll(async () => (await tool(url, secret, 'check_action', { actionId: queued.actionId })).status).toBe('done');

  // A second request that is rejected never sends.
  const second = await tool(url, secret, 'invoke', { operationId: read.operationId, environmentId });
  await expect(dialog(page).getByRole('button', { name: 'Reject' }).first()).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Reject' }).first().click();
  await expect.poll(async () => (await tool(url, secret, 'check_action', { actionId: second.actionId })).status).toBe('rejected');
  expect(hits()).toBe(1);

  // The audit log is complete and intact.
  await dialog(page).getByRole('tab', { name: 'Audit log' }).click();
  await expect(dialog(page).getByText(/The audit log is intact/)).toBeVisible();
  await expect(dialog(page).getByRole('table')).toContainText('invoke');
});

test('ending the session stops the secret from working, and the screen is not on without the flag', async () => {
  const { page } = launched;
  const { url, secret } = await startSession(page);
  expect((await rpc(url, secret, 'ping')).body.result).toBeDefined();
  await dialog(page).getByRole('button', { name: 'End session' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Start session' })).toBeVisible();
  expect((await rpc(url, secret, 'ping').catch(() => ({ status: 0, body: { error: { code: -1, message: 'closed' } } as Rpc }))).body.error).toBeDefined();
});

test('the Agents button is absent when the flag is off', async () => {
  await launched.close();
  launched = await launchApp({ size: { width: 1280, height: 900 } });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(launched.page.getByRole('button', { name: /^Agents/ })).toHaveCount(0);
});
