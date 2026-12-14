import assert from 'node:assert/strict';
import test from 'node:test';
import { describeProbe, looksLikeEmbeddingModel, type ModelProbeResult } from './aiModels.ts';

const result = (over: Partial<ModelProbeResult>): ModelProbeResult => ({ kind: 'chat-json', chat: true, embeddings: false, latencyMs: { chat: 12, embeddings: null }, reasons: { chat: '', embeddings: '' }, dimensions: 0, ...over });

test('the name check agrees with the main process', () => {
  for (const name of ['nomic-embed-text', 'mxbai-embed-large', 'bge-m3', 'all-minilm', 'text-embedding-3-small']) assert.equal(looksLikeEmbeddingModel(name), true, name);
  for (const name of ['qwen2.5:3b', 'llama3.1:8b', 'gpt-4o-mini', '']) assert.equal(looksLikeEmbeddingModel(name), false, name);
});

test('probe results are described for the screen', () => {
  assert.deepEqual(describeProbe('qwen', result({}), 'chat'), { tone: 'ok', text: '"qwen" answered a chat request in 12 ms.' });
  const embedOnly = describeProbe('nomic-embed-text', result({ kind: 'embedding-only', chat: false, embeddings: true }), 'chat');
  assert.equal(embedOnly.tone, 'error');
  assert.match(embedOnly.text, /only creates embeddings and cannot chat/);
  assert.match(describeProbe('x', result({ kind: 'unreachable', chat: false }), 'chat').text, /could not be reached/);
  assert.equal(describeProbe('e', result({ chat: false, embeddings: true, latencyMs: { chat: null, embeddings: 30 } }), 'embedding').text, '"e" created an embedding in 30 ms.');
  assert.equal(describeProbe('e', result({ chat: false, embeddings: false, reasons: { chat: '', embeddings: 'no' } }), 'embedding').tone, 'error');
});

import { connectedText } from './aiModels.ts';
test('the status line says whether search can use embeddings', () => {
  assert.equal(connectedText('qwen2.5:3b', { mode: 'hybrid' }), 'Connected · qwen2.5:3b · semantic search');
  assert.equal(connectedText('qwen2.5:3b', { mode: 'lexical-only' }), 'Connected · qwen2.5:3b · keyword search only');
  assert.equal(connectedText('', null), 'Connected · model ready');
});
