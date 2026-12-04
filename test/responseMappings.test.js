const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mappings = require('../lib/responseMappings');

const variable = { id: 'var:1', name: 'orderId', value: 'old', byEnvironment: {} };
const mapping = {
  id: 'mapping:1', workspaceId: 'ws', operationId: 'orders',
  variableId: variable.id, environmentId: 'dev', segments: ['data', 'items', '0', 'id'], lastError: '',
};

test('extracts a value using exact JSON property segments and array indexes', () => {
  assert.deepEqual(mappings.extract('{"data":{"items":[{"id":42}]}}', mapping.segments), { value: '42' });
  assert.ok(mappings.extract('{"data":{}}', mapping.segments).error);
  assert.ok(mappings.extract('{"data":{"items":[{"id":"[REDACTED]"}]}}', mapping.segments).error);
});

test('updates only matching environment mappings and reports missing values', () => {
  const updated = mappings.update([mapping], [variable], {
    workspaceId: 'ws', operationId: 'orders', environmentId: 'dev', body: '{"data":{"items":[{"id":42}]}}',
  });
  assert.equal(updated.variables[0].byEnvironment.dev, '42');
  assert.equal(updated.variables[0].value, 'old');
  assert.equal(updated.mappings[0].lastError, '');
  const failed = mappings.update(updated.mappings, updated.variables, {
    workspaceId: 'ws', operationId: 'orders', environmentId: 'dev', body: '{}',
  });
  assert.ok(failed.mappings[0].lastError);
  assert.equal(failed.variables[0].byEnvironment.dev, '42');
  assert.equal(mappings.update([mapping], [variable], {
    workspaceId: 'ws', operationId: 'orders', environmentId: 'other', body: '{}',
  }).warnings.length, 0);
});

test('rejects sensitive paths, unavailable variables and environments', () => {
  assert.equal(mappings.validate(mapping, [variable], ['dev']).problems.length, 0);
  assert.ok(mappings.validate({ ...mapping, segments: ['access_token'] }, [variable], ['dev']).problems.length);
  assert.ok(mappings.validate(mapping, [], ['dev']).problems.length);
  assert.ok(mappings.validate(mapping, [variable], []).problems.length);
});

test('persists mapping errors and clears them after a later successful extraction', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-mappings-'));
  const file = path.join(directory, 'mappings.json');
  const context = { workspaceId: 'ws', operationId: 'orders', environmentId: 'dev' };
  const failed = mappings.update([mapping], [variable], { ...context, body: '{}' });
  mappings.save(file, failed.mappings);
  const restored = mappings.load(file);
  assert.match(restored[0].lastError, /not found/);
  const updated = mappings.update(restored, failed.variables, { ...context, body: '{"data":{"items":[{"id":"new"}]}}' });
  assert.equal(updated.mappings[0].lastError, '');
  assert.equal(updated.variables[0].byEnvironment.dev, 'new');
  fs.rmSync(directory, { recursive: true });
});
