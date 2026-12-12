// Locks what the scanner produces for a small generic multi-service project (Spring, Express, FastAPI).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buildFromFolders } = require('../../lib/localScan');
const { expectSnapshot } = require('../helpers/snapshot');

const root = path.join(__dirname, '..', 'fixtures', 'scan-sample');
const source = (name) => ({ folder: path.join(root, name), service: name, label: name });

test('scanning the sample project gives the same operations and report', () => {
  const result = buildFromFolders(['shop-service', 'web-gateway', 'billing-api'].map(source));
  const catalog = JSON.parse(result.text);
  const operations = (catalog.operations || catalog.apis || []).map((op) => ({
    service: op.serviceName, method: op.httpMethod, path: op.pathTemplate, summary: op.summary || '',
    visibility: op.visibility, schemaComplete: op.schemaComplete,
    parameters: ((op.definition && op.definition.operation && op.definition.operation.parameters) || [])
      .map((p) => `${p.in}:${p.name}${p.required ? '*' : ''}:${(p.schema && p.schema.type) || ''}`).sort(),
    origin: op.definition && op.definition['x-apiexplorer'] && op.definition['x-apiexplorer'].origin,
    rules: op.definition && op.definition['x-apiexplorer'] && op.definition['x-apiexplorer'].rules,
  })).sort((a, b) => `${a.service} ${a.path} ${a.method}`.localeCompare(`${b.service} ${b.path} ${b.method}`));
  assert.ok(operations.length >= 8, `expected at least 8 operations, got ${operations.length}`);
  expectSnapshot('characterisation/scan-sample-operations', operations);
  expectSnapshot('characterisation/scan-sample-report', {
    operationCount: result.report.operationCount,
    sources: result.report.sources.map((s) => ({
      source: s.source, service: s.service, operations: s.operations, languages: s.languages, frameworks: s.frameworks,
      files: s.files.map((f) => ({ path: f.path.split('\\').join('/'), status: f.status, operations: f.operations })),
      problems: s.problems,
    })),
    problems: result.report.problems,
  });
  expectSnapshot('characterisation/scan-sample-catalog-keys', Object.keys(catalog).sort());
});

test('the identity of an operation is service plus method plus path today', () => {
  const result = buildFromFolders([source('shop-service')]);
  const catalog = JSON.parse(result.text);
  const list = catalog.operations || catalog.apis || [];
  const keys = list.map((op) => `${op.serviceName} ${op.httpMethod} ${op.pathTemplate}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.some((k) => k.endsWith('GET /shop/v1/items/{itemId}')));
});

test('operation ids are stable across two scans of the same folder', () => {
  const ids = () => JSON.parse(buildFromFolders([source('shop-service')]).text).operations.map((op) => `${op.httpMethod} ${op.pathTemplate} ${op.operationId}`).sort();
  assert.deepEqual(ids(), ids());
});
