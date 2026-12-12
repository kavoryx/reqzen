'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WEIGHTS } = require('../../lib/readiness/rules');
const { scoreOperation, scoreCatalog } = require('../../lib/readiness/score');
const { applyEdits } = require('../../lib/readiness/edits');
const { good, poor, bare, graphql } = require('./helpers');

test('weights add up to 100 and every check is named', () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  assert.deepEqual(Object.keys(scoreOperation(good()).checks).sort(), Object.keys(WEIGHTS).sort());
});

test('a well-documented operation is Ready, a poor one is Not ready, and a bare one is worse', () => {
  const g = scoreOperation(good());
  const p = scoreOperation(poor());
  const b = scoreOperation(bare());
  assert.ok(g.score >= 85, `good ${g.score}`);
  assert.equal(g.grade, 'Ready');
  assert.equal(p.grade, 'Not ready');
  assert.ok(g.score > p.score && p.score > b.score, `${g.score} > ${p.score} > ${b.score}`);
  assert.ok(b.score < 40);
});

test('each check explains itself, and checks that do not apply are left out of the total', () => {
  const g = scoreOperation(good());
  assert.equal(g.checks.description.score, 1);
  assert.equal(g.checks.errors.score, 1);
  assert.deepEqual(g.checks.description.findings, []);
  const b = scoreOperation(bare());
  assert.equal(b.checks.parameters.score, null, 'no parameters, nothing to document');
  assert.equal(b.checks.examples.score, null);
  assert.match(b.checks.description.findings.map((f) => f.message).join(' '), /no summary/i);
  assert.match(b.checks.errors.findings[0].message, /No error responses/);
  assert.match(b.checks.auth.findings[0].message, /No authentication/);
  const p = scoreOperation(poor());
  assert.match(p.checks.parameters.findings.map((f) => f.message).join(' '), /qty \(query\) has no description/);
  assert.match(p.checks.safety.findings[0].message, /repeated POST/);
  assert.ok(p.checks.description.findings.some((f) => f.code === 'description-copy' || f.code === 'description-short'));
});

test('HTTP meaning counts as a safety hint for reads, and an explicit hint counts for writes', () => {
  assert.equal(scoreOperation(good()).checks.safety.score, 1);
  const write = { ...poor(), description: 'Places an order. Repeating the call with the same Idempotency-Key is safe to retry and creates no second order.' };
  assert.equal(scoreOperation(write).checks.safety.score, 1);
  assert.ok(scoreOperation({ ...bare(), httpMethod: 'DELETE' }).checks.safety.score < 1, 'a delete without a stated effect');
});

test('GraphQL operations skip the checks that make no sense for them', () => {
  const g = scoreOperation(graphql());
  for (const name of ['examples', 'errors', 'safety']) assert.equal(g.checks[name], undefined, name);
  assert.equal(g.checks.naming.score, null);
  assert.equal(g.checks.auth.score, null);
  assert.ok(g.score > 50);
});

test('naming looks at the whole service: a different path style is a finding', () => {
  const mk = (path) => ({ ...good(), revisionId: path, pathTemplate: path, definition: { operation: { ...good().definition.operation, operationId: 'x' } } });
  const report = scoreCatalog([mk('/order-lines'), mk('/order-items'), mk('/stock_levels')]);
  const odd = report.services[0].operations.find((o) => o.path === '/stock_levels');
  assert.ok(odd.checks.naming.findings.some((f) => f.code === 'path-inconsistent'));
  assert.equal(report.services[0].operations.find((o) => o.path === '/order-lines').checks.naming.findings.some((f) => f.code === 'path-inconsistent'), false);
  assert.ok(scoreOperation({ ...good(), pathTemplate: '/getOrder/{orderId}' }).checks.naming.findings.some((f) => f.code === 'path-verb'));
});

test('a catalog report: services, the overall mean, and the worst first', () => {
  const report = scoreCatalog([good(), poor(), bare(), { ...good(), revisionId: 'o2', serviceName: 'Billing' }]);
  assert.equal(report.operationCount, 4);
  assert.deepEqual(report.services.map((s) => s.serviceName), ['Billing', 'Shop']);
  assert.ok(['rev-bare', 'rev-poor'].includes(report.worst[0].id));
  assert.ok(report.worst.at(-1).score >= 85, 'the best one is last');
  assert.ok(report.worst[0].topFinding.length > 0);
  const scores = report.worst.map((w) => w.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b));
  const mean = report.services.flatMap((s) => s.operations).reduce((a, o) => a + o.score, 0) / 4;
  assert.ok(Math.abs(report.overall - mean) < 0.1);
  assert.equal(scoreCatalog([]).overall, 0);
  assert.equal(scoreCatalog(null).operationCount, 0);
});

test('scoring is deterministic, offline and does not change its input', () => {
  const ops = [good(), poor(), bare()];
  const before = JSON.stringify(ops);
  const a = JSON.stringify(scoreCatalog(ops));
  assert.equal(a, JSON.stringify(scoreCatalog(ops)));
  assert.equal(JSON.stringify(ops), before);
  const fetchTrap = global.fetch;
  global.fetch = () => { throw new Error('no network in scoring'); };
  try { scoreCatalog(ops); } finally { global.fetch = fetchTrap; }
});

test('accepted edits raise the score; a description the spec already has is never replaced', () => {
  const op = poor();
  const edited = applyEdits(op, { summary: 'Places an order for an item', description: 'Places an order for the given item and quantity. Returns the new order with its status and total.', parameters: { qty: 'How many units to order, as a whole number.', note: 'ignored' } });
  assert.ok(scoreOperation(edited).score > scoreOperation(op).score);
  assert.equal(op.summary, 'Orders', 'the input is untouched');
  const withDoc = { ...poor(), definition: { operation: { parameters: [{ name: 'qty', in: 'query', description: 'Existing words from the spec.', schema: { type: 'integer' } }] } } };
  assert.equal(applyEdits(withDoc, { parameters: { qty: 'Replacement' } }).definition.operation.parameters[0].description, 'Existing words from the spec.');
  assert.equal(applyEdits(op, undefined), op);
});
