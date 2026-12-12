import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S33b: the daily AI token budget and the line that shows today's use, on the AI settings page.
let launched: LaunchedApp;
let server: http.Server;

function fakeOllama(): Promise<http.Server> {
  const s = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'qwen-chat' }] }));
      if (req.url === '/api/chat') return res.end(JSON.stringify({ message: { content: '{"ok": true}' } }));
      res.statusCode = 404;
      return res.end('{}');
    });
  });
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(s)));
}

const nav = (page: Page, title: RegExp) => page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: title }) }).first();

test.beforeEach(async () => {
  server = await fakeOllama();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  launched = await launchApp({
    size: { width: 1440, height: 1000 },
    seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: url, chatModel: 'qwen-chat', model: 'qwen-chat' })),
  });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await nav(launched.page, /^AI model/).click();
});
test.afterEach(async () => {
  await launched.close();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const budget = (page: Page) => page.locator('[data-setting-id="ai.daily-budget"] input');

test('a fresh profile has no limit and no use yet', async () => {
  const { page } = launched;
  await expect(budget(page)).toHaveValue('0');
  await expect(page.getByTestId('ai-usage')).toHaveText('Used today: 0 tokens in 0 AI calls. Cost: none yet.');
});

const savedBudget = () => JSON.parse(fs.readFileSync(path.join(launched.userData, 'doc-agent-settings.json'), 'utf8')).dailyTokenBudget;

test('a daily budget is saved and is still there after leaving and reopening the page', async () => {
  const { page } = launched;
  await budget(page).fill('5000');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect.poll(savedBudget).toBe(5000);
  await nav(page, /^Appearance/).click();
  await nav(page, /^AI model/).click();
  await expect(budget(page)).toHaveValue('5000');
});

test('a budget that is not a whole number is rounded down, not lost', async () => {
  const { page } = launched;
  await budget(page).fill('1500.7');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect.poll(savedBudget).toBe(1500);
  await nav(page, /^Appearance/).click();
  await nav(page, /^AI model/).click();
  await expect(budget(page)).toHaveValue('1500');
});

test('search finds the budget setting once', async () => {
  const { page } = launched;
  await page.getByRole('combobox', { name: 'Search settings' }).fill('daily token budget');
  const options = page.getByRole('listbox', { name: 'Matching settings' }).getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('AI model and provider');
});
