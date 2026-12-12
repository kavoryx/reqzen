'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discover, discoverWithInfo, rerankWithChat, toSearchCandidate, graphqlPath } = require('../../lib/chat/discovery');
const { createEmbeddingCache, operationText, keyFor, embedAll } = require('../../lib/chat/embeddingCache');
const scoring = require('../../lib/chat/scoring');

const shop = require('../../eval/catalogs/shop.json');
const ids = (list) => list.map((c) => c.operationId);

test('ranking fixtures: the right API is first for common requests', async () => {
  const expectations = {
    'list all items': 'shop.items.list',
    'show the details of item 42': 'shop.items.get',
    'find customers': 'shop.customers.list',
    'get order 15': 'shop.orders.get',
    'create an order for customer 7': 'shop.orders.create',
    'cancel order 15': 'shop.orders.cancel',
    'refund payment 9': 'shop.payments.refund',
    'show the shipments for an order': 'shop.shipments.listByOrder',
    'query items by category': 'shop.gql.query.itemsByCategory',
  };
  for (const [query, expected] of Object.entries(expectations)) {
    const found = await discover({ query, catalog: shop });
    assert.equal(found[0] && found[0].operationId, expected, `${query} -> ${ids(found).slice(0, 3).join(', ')}`);
  }
});

test('a read request does not rank a destructive operation first', async () => {
  for (const query of ['show me the orders', 'list customers', 'get the details of item 42']) {
    const found = await discover({ query, catalog: shop });
    const top = shop.operations.find((o) => o.operationId === found[0].operationId);
    assert.equal(top.destructive, false, `${query} -> ${top.operationId}`);
  }
});

test('every candidate has a score, its parts, reasons and warnings, and exists in the catalog', async () => {
  const known = new Set(shop.operations.map((o) => o.operationId));
  const found = await discover({ query: 'create an order for customer 7', catalog: shop, entities: [{ kind: 'id', value: '7' }] });
  assert.ok(found.length > 0);
  for (const c of found) {
    assert.ok(known.has(c.operationId));
    assert.ok(c.score > 0 && c.score <= 1);
    assert.deepEqual(Object.keys(c.parts), ['lexical', 'semantic', 'structural', 'rerank']);
    assert.ok(Array.isArray(c.why) && Array.isArray(c.warnings));
  }
  const top = found[0];
  assert.equal(top.operationId, 'shop.orders.create');
  assert.ok(top.why.some((w) => /POST matches "create"/.test(w)));
  assert.ok(top.warnings.includes('changes data (POST)'));
  assert.deepEqual(ids(found), [...ids(found)].sort((a, b) => found.find((c) => c.operationId === b).score - found.find((c) => c.operationId === a).score || a.localeCompare(b)));
});

test('without embeddings or a chat model the weights are shared between keywords and structure', async () => {
  const info = await discoverWithInfo({ query: 'list all items', catalog: shop });
  assert.deepEqual(info.weights, { lexical: 0.6667, semantic: 0, structural: 0.3333, rerank: 0 });
  assert.deepEqual(info.signals, { semantic: false, rerank: false });
  assert.equal(info.candidates[0].parts.semantic, null);
  assert.equal(info.candidates[0].parts.rerank, null);
});

test('nothing that is not in the catalog can be returned, even if the model names it', async () => {
  const rerank = async () => ['made.up.operation', 'shop.orders.get', 'shop.orders.list', 'shop.orders.get', 42, null];
  const info = await discoverWithInfo({ query: 'orders', catalog: shop, rerank });
  const known = new Set(shop.operations.map((o) => o.operationId));
  assert.ok(info.candidates.every((c) => known.has(c.operationId)));
  assert.ok(info.signals.rerank);
  const byId = Object.fromEntries(info.candidates.map((c) => [c.operationId, c]));
  assert.ok(byId['shop.orders.get'].parts.rerank > byId['shop.orders.list'].parts.rerank, 'the model order is used, for the ids that were offered');
});

test('a reranker that fails or says nothing useful is skipped with a note, and the weights stay shared', async () => {
  for (const rerank of [async () => { throw new Error('model offline'); }, async () => ['nope'], async () => 'x', async () => []]) {
    const info = await discoverWithInfo({ query: 'orders', catalog: shop, rerank });
    assert.equal(info.signals.rerank, false);
    assert.equal(info.candidates[0].operationId, 'shop.orders.list');
    assert.ok(info.notes.some((n) => /Reranking was skipped/.test(n)));
    assert.equal(info.weights.rerank, 0);
  }
});

test('a reranker can change the order among close candidates, and the part shows in the score', async () => {
  const base = await discoverWithInfo({ query: 'orders', catalog: shop });
  const lead = base.candidates[1].score, third = base.candidates[3];
  assert.equal(third.score, lead, 'these candidates are tied on keywords and structure');
  const info = await discoverWithInfo({ query: 'orders', catalog: shop, rerank: async (q, offered) => [third.operationId, ...offered.map((o) => o.operationId).filter((i) => i !== third.operationId)] });
  const at = (id) => info.candidates.findIndex((c) => c.operationId === id);
  assert.ok(at(third.operationId) < at(base.candidates[1].operationId), 'the model\'s favourite moves ahead of the candidates it was tied with');
  assert.equal(info.candidates[at(third.operationId)].parts.rerank, 1);
  assert.deepEqual(info.weights, { lexical: 0.5333, semantic: 0, structural: 0.2667, rerank: 0.2 });
});

test('rerankWithChat sends only method, path and summary, redacted, and returns the ranked ids', async () => {
  const calls = [];
  const rerank = rerankWithChat(async (system, user) => { calls.push({ system, user }); return { ranked: ['a', 'b'] }; });
  const out = await rerank('find things with Bearer abcdefghijklmnop1234', [{ operationId: 'a', method: 'GET', path: '/a', summary: 'A' }, { operationId: 'b', method: 'POST', path: '/b', summary: 'B' }]);
  assert.deepEqual(out, ['a', 'b']);
  assert.equal(/abcdefghijklmnop1234/.test(calls[0].user), false);
  assert.match(calls[0].user, /a \| GET \/a \| A/);
  assert.deepEqual(await rerankWithChat(async () => 'junk')('q', []), []);
});

// A fake embedding model: texts about orders and customers get nearby vectors, so a query with no shared keyword can still find the API.
const topicVector = (text) => {
  const t = String(text).toLowerCase();
  return [/order|purchase|buy/.test(t) ? 1 : 0, /customer|buyer|client/.test(t) ? 1 : 0, /item|product/.test(t) ? 1 : 0, 0.1];
};

test('semantic matching uses cached embeddings and finds an API the keywords miss', async () => {
  const cache = createEmbeddingCache();
  let calls = 0;
  const embed = async (texts) => { calls += 1; return texts.map(topicVector); };
  const embeddings = { embed, model: 'fake-embed', cache };
  const info = await discoverWithInfo({ query: 'retrieve my buyers', catalog: shop, embeddings });
  assert.equal(info.signals.semantic, true);
  assert.deepEqual(info.weights, { lexical: 0.4706, semantic: 0.2941, structural: 0.2353, rerank: 0 });
  assert.ok(ids(info.candidates).slice(0, 3).some((id) => id.startsWith('shop.customers.')), ids(info.candidates).join(', '));
  assert.ok(info.candidates[0].parts.semantic > 0);
  assert.ok(cache.size > 0);
  const before = calls;
  await discoverWithInfo({ query: 'retrieve my buyers', catalog: shop, embeddings });
  assert.equal(calls - before, 1, 'only the query is embedded again; the operations come from the cache');
});

test('an embedding model that fails is skipped with a note and the weights fall back', async () => {
  for (const embed of [async () => { throw new Error('embedding server down'); }, async () => [[1]], async () => 'x']) {
    const info = await discoverWithInfo({ query: 'list all items', catalog: shop, embeddings: { embed, model: 'm', cache: createEmbeddingCache() } });
    assert.equal(info.signals.semantic, false);
    assert.ok(info.notes.some((n) => /Semantic matching was skipped/.test(n)));
    assert.equal(info.candidates[0].operationId, 'shop.items.list');
    assert.equal(info.candidates[0].parts.semantic, null);
  }
});

test('structure alone is not evidence: a request that matches nothing returns no candidates', async () => {
  for (const query of ['what is the weather today', 'write me a poem about spring', 'book a flight to Paris', 'get it', 'show me everything']) {
    assert.deepEqual(await discover({ query, catalog: shop }), [], query);
  }
  assert.equal(scoring.decide(await discover({ query: 'what is the weather today', catalog: shop })).action, 'clarify');
});

test('empty, hostile or malformed input never throws and never returns unknown operations', async () => {
  for (const query of ['', '   ', undefined, null, 'x'.repeat(100000), '{'.repeat(5000), '\u0000\u0001', 42]) {
    const out = await discover({ query, catalog: shop });
    assert.ok(Array.isArray(out));
  }
  for (const catalog of [undefined, null, {}, { operations: null }, { operations: [null, {}, { operationId: '' }, { operationId: 5 }] }]) assert.deepEqual(await discover({ query: 'list items', catalog }), []);
  assert.deepEqual(await discover({}), []);
});

test('repeated operation ids count once, and the limit is respected', async () => {
  const dup = { operations: [shop.operations[0], shop.operations[0], ...shop.operations.slice(1)] };
  const found = await discover({ query: 'orders', catalog: dup, limit: 3 });
  assert.equal(found.length, 3);
  assert.equal(new Set(ids(found)).size, 3);
});

test('results are deterministic and ties break by operation id', async () => {
  const a = await discover({ query: 'orders', catalog: shop });
  const b = await discover({ query: 'orders', catalog: { operations: [...shop.operations].reverse() } });
  assert.deepEqual(a, b);
});

test('the version rule prefers the highest version, and an explicit version wins', async () => {
  const catalog = { operations: [
    { operationId: 'u1', method: 'GET', path: '/v1/users', summary: 'List users', params: [], responseFields: [] },
    { operationId: 'u2', method: 'GET', path: '/v2/users', summary: 'List users', params: [], responseFields: [] },
  ] };
  assert.equal((await discover({ query: 'list users', catalog }))[0].operationId, 'u2');
  assert.ok((await discover({ query: 'list users', catalog }))[0].why.includes('highest version v2'));
  assert.equal((await discover({ query: 'list users v1', catalog }))[0].operationId, 'u1');
});

test('named values the user gave raise APIs that accept them', async () => {
  const entities = [{ kind: 'pair', name: 'customerId', value: '7' }];
  const found = await discover({ query: 'orders for customerId=7', catalog: shop, entities });
  assert.ok(found.slice(0, 3).some((c) => c.operationId === 'shop.orders.listByCustomer' || c.operationId === 'shop.orders.create'));
  const withIt = found.find((c) => c.why.some((w) => /accepts customerId/.test(w)));
  assert.ok(withIt);
});

test('GraphQL candidates use their field name and carry permission warnings', async () => {
  const catalog = { operations: [{ operationId: 'g.q.itemsByRegion', protocol: 'graphql', operationType: 'query', method: 'POST', path: '/api/graphql', field: 'itemsByRegion', summary: 'List items by region', params: [{ name: 'region', in: 'argument', required: true }], responseFields: [], permissions: ['admin:read'] }] };
  const found = await discover({ query: 'list items by region', catalog });
  assert.equal(found[0].operationId, 'g.q.itemsByRegion');
  assert.deepEqual(found[0].warnings, ['needs permission admin:read']);
  assert.equal(toSearchCandidate(catalog.operations[0]).path, '/items/region');
  assert.equal(graphqlPath('getOrderByCustomerId'), '/get/order/customer/id');
});

test('the embedding cache keys on model and text, stores no text or secrets, and survives a restart', () => {
  const op = { method: 'GET', path: '/items', summary: 'List items with Bearer abcdefghijklmnop1234', params: [{ name: 'page' }], responseFields: ['id'] };
  const text = operationText(op);
  assert.equal(/abcdefghijklmnop1234/.test(text), false, 'secrets are redacted before embedding');
  assert.match(text, /GET \/items.*inputs: page.*returns: id/);
  assert.notEqual(keyFor('m1', text), keyFor('m2', text));
  assert.notEqual(keyFor('m1', text), keyFor('m1', `${text} changed`));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-emb-')), 'e.json');
  const cache = createEmbeddingCache({ file });
  cache.set(keyFor('m1', text), [0.123456789, 0.5]);
  cache.set('not-a-key', [1]);
  cache.set(keyFor('m1', 'x'), []);
  cache.set(keyFor('m1', 'y'), [NaN]);
  cache.save();
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(/List items|GET/.test(raw), false, 'the text itself is never stored');
  const reloaded = createEmbeddingCache({ file });
  assert.deepEqual(reloaded.get(keyFor('m1', text)), [0.12346, 0.5]);
  assert.equal(reloaded.size, 2 - 1 + 0 + 0 + 0, 'invalid vectors are not kept');
  const small = createEmbeddingCache({ max: 2 });
  for (let i = 0; i < 5; i += 1) small.set(keyFor('m', String(i)), [i + 1]);
  assert.equal(small.size, 2);
  fs.writeFileSync(file, '{broken');
  assert.equal(createEmbeddingCache({ file }).size, 0);
});

test('embedAll embeds only what is missing, in batches, and fails clearly on a bad answer', async () => {
  const cache = createEmbeddingCache();
  const batches = [];
  const embed = async (texts) => { batches.push(texts.length); return texts.map(() => [1, 0]); };
  const ops = Array.from({ length: 70 }, (_, i) => ({ operationId: `o${i}`, method: 'GET', path: `/p${i}` }));
  const out = await embedAll({ embed, model: 'm', query: 'q', operations: ops, cache });
  assert.deepEqual(batches, [1, 32, 32, 6]);
  assert.equal(out.byOperationId.size, 70);
  batches.length = 0;
  await embedAll({ embed, model: 'm', query: 'q2', operations: ops, cache });
  assert.deepEqual(batches, [1]);
  await assert.rejects(() => embedAll({ embed: async () => [[1]], model: 'm', query: 'q', operations: ops.slice(0, 2), cache: createEmbeddingCache() }), /unexpected answer/);
});

test('later in a chain, an operation an earlier response can feed is preferred ("list their orders")', async () => {
  const customersGet = shop.operations.find((o) => o.operationId === 'shop.customers.get');
  const alone = await discover({ query: 'list their orders', catalog: shop });
  const chained = await discover({ query: 'list their orders', catalog: shop, previous: [customersGet] });
  assert.equal(alone[0].operationId, 'shop.orders.list');
  assert.equal(chained[0].operationId, 'shop.orders.listByCustomer');
  assert.ok(chained[0].why.some((w) => /takes customerId from the earlier step/.test(w)));
});

test('"get the first one" is read as the thing the earlier step produced, and says so; with no earlier step it matches nothing', async () => {
  const customersList = shop.operations.find((o) => o.operationId === 'shop.customers.list');
  const info = await discoverWithInfo({ query: 'get the first one', catalog: shop, previous: [customersList] });
  assert.equal(info.candidates[0].operationId, 'shop.customers.get');
  assert.ok(info.notes.some((n) => /as being about the customer from the earlier step/.test(n)));
  assert.deepEqual(await discover({ query: 'get the first one', catalog: shop }), []);
  const unrelated = await discoverWithInfo({ query: 'what is the weather today', catalog: shop, previous: [customersList] });
  assert.deepEqual(unrelated.candidates, [], 'a request with its own content is not rewritten');
});
