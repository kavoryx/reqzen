'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const x = require('../../lib/readiness/export');
const { good, poor, bare, graphql } = require('./helpers');
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'sample', 'catalog.json'), 'utf8')).operations;
const ops = [good(), poor(), bare(), graphql()];

test('llms.txt has a title, a summary line and one item per REST operation, and passes its own check', () => {
  const text = x.toLlmsTxt(ops, { title: 'Shop' });
  assert.deepEqual(x.validateLlmsTxt(text), []);
  assert.ok(text.startsWith('# Shop\n\n> 3 operations in 1 service.'));
  assert.match(text, /- `GET \/orders\/\{orderId\}`: Returns one order by its id/);
  assert.doesNotMatch(text, /graphql/i, 'GraphQL operations are not listed as REST routes');
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
  assert.ok(x.validateLlmsTxt('no title').length >= 2);
  assert.ok(x.validateLlmsTxt('# T\n\n> s\n\n## S\n\n- bad line').some((p) => /Line 7/.test(p)));
});

test('a multi-line or markup-laden summary stays on one line', () => {
  const text = x.toLlmsTxt([{ ...good(), summary: 'Line one\n## injected heading\nline three' }], { title: 'T\n# two' });
  assert.deepEqual(x.validateLlmsTxt(text), []);
  assert.equal(text.split('\n').filter((l) => l.startsWith('# ')).length, 1);
});

test('tool definitions: unique valid names, a JSON-Schema input, and behaviour hints from the HTTP method', () => {
  const tools = x.toToolDefinitions(ops);
  assert.equal(tools.length, 3);
  assert.deepEqual(x.validateToolDefinitions(tools), []);
  const get = tools.find((t) => t['x-reqzen'].method === 'GET');
  assert.equal(get.name, 'getOrder');
  assert.deepEqual(get.inputSchema.required, ['orderId']);
  assert.deepEqual(get.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  const del = tools.find((t) => t['x-reqzen'].method === 'DELETE');
  assert.equal(del.annotations.destructiveHint, true);
  const dup = x.toToolDefinitions([good(), { ...good(), revisionId: 'again' }]);
  assert.equal(new Set(dup.map((t) => t.name)).size, 2, 'repeated names get a suffix');
  assert.ok(x.validateToolDefinitions([{ name: 'bad name', description: '', inputSchema: { type: 'object', properties: {}, required: ['x'] }, annotations: {} }]).length >= 4);
});

test('enriched OpenAPI declares path parameters, has responses everywhere, and keeps accepted wording', () => {
  const edits = { 'rev-poor': { summary: 'Places an order for an item', description: 'Places an order for the item and quantity given.', parameters: { qty: 'How many units to order.' } } };
  const doc = x.toOpenApi(ops, { title: 'Shop', version: '2.0.0', edits });
  assert.deepEqual(x.validateOpenApi(doc), []);
  assert.equal(doc.openapi, '3.0.3');
  assert.equal(doc.info.version, '2.0.0');
  assert.equal(doc.paths['/Orders/doIt'].post.summary, 'Places an order for an item');
  assert.equal(doc.paths['/Orders/doIt'].post.parameters.find((p) => p.name === 'qty').description, 'How many units to order.');
  assert.ok(doc.paths['/x'].delete.responses.default, 'a missing response section is marked as undocumented, not invented');
  assert.equal(doc.paths['/orders/{orderId}'].get.parameters.find((p) => p.name === 'orderId').required, true);
  const missingParam = x.toOpenApi([{ ...bare(), pathTemplate: '/things/{id}' }]);
  assert.equal(missingParam.paths['/things/{id}'].delete.parameters[0].name, 'id');
  assert.deepEqual(x.validateOpenApi(missingParam), []);
  assert.ok(x.validateOpenApi({ openapi: '2.0', info: {}, paths: { nope: { get: { responses: {} } } } }).length >= 4);
});

test('the sample project: scores rise after accepting every suggestion and all three exports validate', async () => {
  const { scoreCatalog } = require('../../lib/readiness/score');
  const { suggestFor } = require('../../lib/readiness/suggest');
  const before = scoreCatalog(sample);
  const edits = {};
  for (const op of sample) { const s = await suggestFor(op); if (s) edits[op.revisionId] = { ...s.edit, acceptedAt: '2026-12-11T00:00:00Z' }; }
  assert.ok(Object.keys(edits).length > 0);
  const after = scoreCatalog(sample, { edits });
  assert.ok(after.overall > before.overall + 10, `${before.overall} -> ${after.overall}`);
  assert.ok(after.worst[0].score >= before.worst[0].score);
  assert.deepEqual(x.validateLlmsTxt(x.toLlmsTxt(sample, { title: 'shop-service', edits })), []);
  assert.deepEqual(x.validateToolDefinitions(x.toToolDefinitions(sample, { edits })), []);
  assert.deepEqual(x.validateOpenApi(x.toOpenApi(sample, { title: 'shop-service', edits })), []);
  const rest = sample.filter((o) => o.protocol !== 'graphql' && !o.graphql);
  assert.ok(x.toLlmsTxt(sample, { edits }).includes(`Agent-readiness score ${scoreCatalog(rest, { edits }).overall}/100`), 'the exported score is the score after accepting');
});
