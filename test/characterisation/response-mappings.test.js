// Response mappings: extracting a scalar from a JSON response and storing it as a variable value for one environment.
const test = require('node:test');
const assert = require('node:assert/strict');
const mappings = require('../../lib/responseMappings');
const { expectSnapshot } = require('../helpers/snapshot');

test('extract returns scalars and explains why other values are refused', () => {
  const body = JSON.stringify({ data: { id: 'item-1', count: 3, ok: true, nested: { a: 1 }, list: [1, 2], token: '[REDACTED]' } });
  expectSnapshot('characterisation/mapping-extract', {
    id: mappings.extract(body, ['data', 'id']),
    count: mappings.extract(body, ['data', 'count']),
    ok: mappings.extract(body, ['data', 'ok']),
    object: mappings.extract(body, ['data', 'nested']),
    array: mappings.extract(body, ['data', 'list']),
    missing: mappings.extract(body, ['data', 'nope']),
    redacted: mappings.extract(body, ['data', 'token']),
    notJson: mappings.extract('plain text', ['a']),
  });
});

test('update writes the extracted value only for the matching workspace, operation and environment', () => {
  const variables = [{ id: 'var:1', name: 'itemId', value: '', byEnvironment: {} }];
  const list = [
    { id: 'map:1', workspaceId: 'w1', operationId: 'op-1', variableId: 'var:1', environmentId: 'dev', segments: ['data', 'id'], lastError: '' },
    { id: 'map:2', workspaceId: 'w1', operationId: 'op-2', variableId: 'var:1', environmentId: 'dev', segments: ['data', 'id'], lastError: '' },
    { id: 'map:3', workspaceId: 'w1', operationId: 'op-1', variableId: 'var:9', environmentId: 'dev', segments: ['data', 'id'], lastError: '' },
  ];
  const result = mappings.update(list, variables, { workspaceId: 'w1', operationId: 'op-1', environmentId: 'dev', body: '{"data":{"id":"item-7"}}' });
  expectSnapshot('characterisation/mapping-update', result);
});
