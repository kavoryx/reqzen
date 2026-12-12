const test = require('node:test');
const assert = require('node:assert/strict');
const { probe, looksLikeEmbeddingModel, chatSlotMessage, CHAT_USER, EMBED_TEXT } = require('../../lib/ai/probe');
const { searchWeights, aiHealth } = require('../../lib/ai/health');

/** A stub provider with a chosen set of capabilities. */
function stub({ chat = true, embeddings = false, down = false } = {}) {
  const calls = [];
  return {
    calls,
    chat: async (system, user) => {
      calls.push(['chat', user]);
      if (down) throw new Error('The AI server could not be reached.');
      if (!chat) throw Object.assign(new Error('The local model returned status 400.'), { status: 400, detail: '{"error":"\\"nomic-embed-text\\" does not support chat"}' });
      return '{"ok": true}';
    },
    embed: async (texts) => {
      calls.push(['embed', texts[0]]);
      if (down) throw new Error('The AI server could not be reached.');
      if (!embeddings) throw Object.assign(new Error('The local model returned status 400.'), { status: 400, detail: 'does not support embeddings' });
      return [[0.1, 0.2, 0.3, 0.4]];
    },
  };
}

test('every capability combination is classified', async () => {
  const both = await probe(stub({ chat: true, embeddings: true }));
  assert.deepEqual([both.kind, both.chat, both.embeddings, both.dimensions], ['chat-json', true, true, 4]);
  const chatOnly = await probe(stub({ chat: true, embeddings: false }));
  assert.deepEqual([chatOnly.kind, chatOnly.chat, chatOnly.embeddings], ['chat-json', true, false]);
  const embedOnly = await probe(stub({ chat: false, embeddings: true }));
  assert.deepEqual([embedOnly.kind, embedOnly.chat, embedOnly.embeddings], ['embedding-only', false, true]);
  const neither = await probe(stub({ chat: false, embeddings: false }));
  assert.deepEqual([neither.kind, neither.chat, neither.embeddings], ['unusable', false, false]);
  const down = await probe(stub({ down: true }));
  assert.equal(down.kind, 'unreachable');
});

test('latencies are measured and an unreachable server is asked only once', async () => {
  const ok = await probe(stub({ chat: true, embeddings: true }));
  assert.ok(Number.isInteger(ok.latencyMs.chat) && Number.isInteger(ok.latencyMs.embeddings));
  const provider = stub({ down: true });
  await probe(provider);
  assert.deepEqual(provider.calls.map((c) => c[0]), ['chat']); // no point asking for embeddings from a server that is not there
});

test('the probe sends only the fixed test texts', async () => {
  const provider = stub({ chat: true, embeddings: true });
  await probe(provider);
  assert.deepEqual(provider.calls, [['chat', CHAT_USER], ['embed', EMBED_TEXT]]);
});

test('wants limits what is tested', async () => {
  const chatOnly = stub({ chat: true, embeddings: true });
  const a = await probe({ ...chatOnly, wants: 'chat' });
  assert.deepEqual(chatOnly.calls.map((c) => c[0]), ['chat']);
  assert.equal(a.kind, 'chat-json');
  const embedOnly = stub({ chat: false, embeddings: true });
  const b = await probe({ ...embedOnly, wants: 'embedding' });
  assert.deepEqual(embedOnly.calls.map((c) => c[0]), ['embed']);
  assert.equal(b.kind, 'embedding');
});

test('a chat probe that fails with HTTP 400 still checks embeddings, so the embedding-only case is recognised', async () => {
  const provider = stub({ chat: false, embeddings: true });
  const r = await probe({ ...provider, wants: 'chat' });
  assert.equal(r.kind, 'unusable'); // asked about chat only: no embedding test, so it cannot be called embedding-only
  const both = await probe({ ...provider, wants: 'both' });
  assert.equal(both.kind, 'embedding-only');
});

test('an empty chat answer counts as a failure', async () => {
  const r = await probe({ chat: async () => '  ', embed: async () => [[1]], wants: 'both' });
  assert.equal(r.chat, false);
  assert.equal(r.kind, 'embedding-only');
});

test('the embedding-only-in-the-chat-slot case gives the blocking message', async () => {
  const r = await probe(stub({ chat: false, embeddings: true }));
  const message = chatSlotMessage('nomic-embed-text', r);
  assert.match(message, /only creates embeddings and cannot chat/);
  assert.match(message, /Choose it as the Embedding model/);
  assert.equal(chatSlotMessage('qwen2.5:3b', { kind: 'chat-json', reasons: {} }), '');
});

test('names that look like embedding models are recognised, chat models are not', () => {
  for (const name of ['nomic-embed-text', 'nomic-embed-text:latest', 'mxbai-embed-large', 'bge-m3', 'all-minilm', 'snowflake-arctic-embed', 'text-embedding-3-small']) assert.equal(looksLikeEmbeddingModel(name), true, name);
  for (const name of ['qwen2.5:3b', 'llama3.1:8b', 'gpt-4o-mini', 'llama-3.3-70b-versatile', '']) assert.equal(looksLikeEmbeddingModel(name), false, name);
});

test('without an embedding model the semantic weight is shared by the others and still adds up to 1', () => {
  const full = searchWeights({ semantic: true, rerank: true });
  assert.deepEqual(full, { lexical: 0.4, semantic: 0.25, structural: 0.2, rerank: 0.15 });
  const noEmbed = searchWeights({ semantic: false, rerank: true });
  assert.equal(noEmbed.semantic, 0);
  assert.equal(Math.round(Object.values(noEmbed).reduce((a, b) => a + b, 0) * 1000) / 1000, 1);
  assert.ok(noEmbed.lexical > 0.4 && noEmbed.lexical < 0.6);
  const lexicalOnly = searchWeights({});
  assert.deepEqual(lexicalOnly, { lexical: 0.6667, semantic: 0, structural: 0.3333, rerank: 0 });
});

test('health: no embedding model means lexical-only search, with the reason', () => {
  const none = aiHealth({ provider: 'local', chatModel: 'qwen2.5:3b', embeddingModel: '' });
  assert.equal(none.mode, 'lexical-only');
  assert.equal(none.chatReady, true);
  assert.ok(none.messages.some((m) => /No embedding model is selected/.test(m)));
  const hybrid = aiHealth({ provider: 'local', chatModel: 'qwen2.5:3b', embeddingModel: 'nomic-embed-text' });
  assert.equal(hybrid.mode, 'hybrid');
  assert.equal(hybrid.weights.semantic, 0.25);
  const broken = aiHealth({ provider: 'local', chatModel: 'nomic-embed-text', embeddingModel: 'nomic-embed-text' }, { chat: { kind: 'embedding-only' }, embedding: { embeddings: true } });
  assert.equal(broken.chatReady, false);
  assert.ok(broken.messages.some((m) => /only creates embeddings/.test(m)));
  const claude = aiHealth({ provider: 'claude', chatModel: 'claude', embeddingModel: 'x' });
  assert.equal(claude.mode, 'lexical-only');
});

const { normalizeModels } = require('../../lib/ai/models');

test('settings saved before the split: a chat model stays in the chat slot', () => {
  assert.deepEqual(normalizeModels({ model: 'qwen2.5:3b' }), { chatModel: 'qwen2.5:3b', embeddingModel: '', migrated: '' });
  assert.deepEqual(normalizeModels({}), { chatModel: '', embeddingModel: '', migrated: '' });
});

test('settings saved before the split: an embedding model moves to the embedding slot and the chat slot is left empty', () => {
  assert.deepEqual(normalizeModels({ model: 'nomic-embed-text' }), { chatModel: '', embeddingModel: 'nomic-embed-text', migrated: 'embedding-moved' });
  assert.deepEqual(normalizeModels({ model: 'nomic-embed-text', embeddingModel: 'mxbai-embed-large' }), { chatModel: '', embeddingModel: 'mxbai-embed-large', migrated: 'embedding-moved' });
});

test('new settings are read as they are, including an intentionally empty chat model', () => {
  assert.deepEqual(normalizeModels({ chatModel: '', embeddingModel: 'nomic-embed-text', model: 'nomic-embed-text' }), { chatModel: '', embeddingModel: 'nomic-embed-text', migrated: '' });
  assert.deepEqual(normalizeModels({ chatModel: 'llama3.1:8b', embeddingModel: 'bge-m3' }), { chatModel: 'llama3.1:8b', embeddingModel: 'bge-m3', migrated: '' });
});
