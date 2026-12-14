import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S32: separate chat and embedding models, a probe that spots an embedding-only model in the chat slot, and keyword-only search
// when there is no embedding model. A small fake Ollama on loopback stands in for the model server.
let launched: LaunchedApp;
let server: http.Server;
let url = '';

function fakeOllama(): Promise<http.Server> {
  const s = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const send = (status: number, json: unknown) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
      // `odd-vector-model` embeds but cannot chat, and its name does not give that away.
      const embedOnly = body.model === 'nomic-embed-text' || body.model === 'odd-vector-model';
      if (req.url === '/api/tags') return send(200, { models: [{ name: 'qwen-chat' }, { name: 'nomic-embed-text' }, { name: 'odd-vector-model' }] });
      if (req.url === '/api/chat') return embedOnly ? send(400, { error: `"${body.model}" does not support chat` }) : send(200, { message: { content: '{"ok": true}' } });
      if (req.url === '/api/embed') return embedOnly ? send(200, { embeddings: [[0.1, 0.2, 0.3]] }) : send(400, { error: 'does not support embeddings' });
      return send(404, {});
    });
  });
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(s)));
}

test.beforeEach(async () => {
  server = await fakeOllama();
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  launched = await launchApp({
    size: { width: 1440, height: 1000 },
    // The old single "model" is an embedding model: the case this step fixes.
    seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: url, model: 'nomic-embed-text' })),
  });
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  const nav = (page: Page, title: RegExp) => page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: title }) }).first();
  await nav(launched.page, /^AI model/).click();
});
test.afterEach(async () => {
  await launched.close();
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const chatField = (page: Page) => page.locator('[data-setting-id="ai.installed-model"] select');
const embeddingField = (page: Page) => page.locator('[data-setting-id="ai.embedding-model"] select');

test('a saved embedding-only model is moved to the Embedding model and the chat slot asks for a chat model', async () => {
  const { page } = launched;
  await expect(page.getByTestId('ai-models-migrated')).toContainText('moved to the Embedding model');
  await expect(embeddingField(page)).toHaveValue('nomic-embed-text');
  await expect(chatField(page)).toHaveValue('');
  await expect(page.getByTestId('ai-health')).toContainText('No chat model is selected');
});

test('embedding models are not offered for chat, and the probe says why if one is chosen anyway', async () => {
  const { page } = launched;
  await expect(chatField(page).locator('option')).toHaveText(['Choose a chat model', 'odd-vector-model', 'qwen-chat']);
  await expect(page.locator('[data-setting-id="ai.installed-model"]')).toContainText('nomic-embed-text) are not listed here because they cannot chat');
  await chatField(page).selectOption('qwen-chat');
  await expect(page.getByTestId('ai-chat-check')).toContainText('answered a chat request');
  await embeddingField(page).selectOption('nomic-embed-text');
  await expect(page.getByTestId('ai-embedding-check')).toContainText('created an embedding');
});

test('a chat model that is really embedding-only shows a clear error and the right pickers, and cannot be saved', async () => {
  const { page } = launched;
  await chatField(page).selectOption('odd-vector-model');
  const check = page.getByTestId('ai-chat-check');
  await expect(check).toContainText('only creates embeddings and cannot chat');
  await expect(check).toContainText('Choose it as the Embedding model');
  await expect(embeddingField(page).locator('option', { hasText: 'odd-vector-model' })).toHaveCount(1); // the embedding picker offers it
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.locator('.toast')).toContainText('only creates embeddings');
});

test('saving chat and embedding models, then the status line says semantic search is on; with no embedding model it says keywords only', async () => {
  const { page } = launched;
  await chatField(page).selectOption('qwen-chat');
  await embeddingField(page).selectOption('nomic-embed-text');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByTestId('ai-health')).toHaveCount(0);
  await expect(page.locator('.model-status').last()).toContainText('semantic search');
  await embeddingField(page).selectOption('');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByTestId('ai-health')).toContainText('No embedding model is selected, so catalog search uses keywords only.');
});
