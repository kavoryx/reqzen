import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bodyMediaTypesForOperation, formatForMediaType, mediaTypeForFormat, emptyRequestBody, legacyRequestBody, resolveRequestBodyVariables,
  customRequestContentType, requestBodyFromOperation, requestBodyFromHistory, effectiveBodyMediaType, mediaTypeBase, requestBodyText,
  graphqlBodyValue, schemaExample, parseCustomRequestHeaders, customRequestHeaderText,
} from './requestBody.ts';
import type { Operation } from '../types/api.ts';

const withBody = (httpMethod: string, content: Record<string, unknown>) => ({ operationId: 'o', httpMethod, pathTemplate: '/x', serviceName: 's',
  definition: { operation: { requestBody: { required: true, content } } } }) as unknown as Operation;

test('media types: format, round trip and base', () => {
  assert.equal(formatForMediaType('application/vnd.x+json'), 'json');
  assert.equal(formatForMediaType('text/xml'), 'xml');
  assert.equal(formatForMediaType('text/csv'), 'text');
  assert.equal(formatForMediaType('image/png'), 'custom');
  assert.equal(mediaTypeForFormat('json', 'application/vnd.x+json'), 'application/vnd.x+json');
  assert.equal(mediaTypeForFormat('xml'), 'application/xml');
  assert.equal(mediaTypeForFormat('custom', 'x/y'), 'x/y');
  assert.equal(mediaTypeBase('Application/JSON; charset=utf-8'), 'application/json');
});

test('bodyMediaTypesForOperation prefers JSON and reports required', () => {
  const c = bodyMediaTypesForOperation(withBody('POST', { 'text/plain': {}, 'application/json': { example: { a: 1 } } }));
  assert.equal(c.recommendedMediaType, 'application/json');
  assert.equal(c.required, true);
  assert.deepEqual(c.example, { a: 1 });
  assert.equal(bodyMediaTypesForOperation(null).recommendedMediaType, '');
});

test('emptyRequestBody and legacyRequestBody', () => {
  assert.equal(emptyRequestBody().mode, 'none');
  assert.equal(emptyRequestBody('raw', 'application/json').format, 'json');
  assert.equal(legacyRequestBody('{"a":1}').mediaType, 'application/json');
  assert.equal(legacyRequestBody('plain').mediaType, 'text/plain; charset=utf-8');
  assert.equal(legacyRequestBody('').mode, 'none');
  assert.equal(legacyRequestBody({ mode: 'bogus', value: 'v' }).mode, 'raw');
  assert.equal(legacyRequestBody({ mode: 'graphql', query: 'q' }).query, 'q');
});

test('requestBodyFromOperation builds a starter body per media type', () => {
  assert.equal(requestBodyFromOperation(withBody('GET', {})).mode, 'none');
  assert.equal(requestBodyFromOperation(withBody('POST', { 'application/x-www-form-urlencoded': {} })).mode, 'form-urlencoded');
  assert.equal(requestBodyFromOperation(withBody('POST', { 'multipart/form-data': {} })).mode, 'multipart');
  assert.equal(requestBodyFromOperation(withBody('PUT', { 'application/octet-stream': {} })).mode, 'binary');
  const json = requestBodyFromOperation(withBody('POST', { 'application/json': { schema: { type: 'object', properties: { n: { type: 'integer' }, s: { type: 'string' } } } } }));
  assert.deepEqual(JSON.parse(json.value), { n: 0, s: '' });
  const ex = requestBodyFromOperation(withBody('POST', { 'application/json': { example: { z: 1 } } }));
  assert.deepEqual(JSON.parse(ex.value), { z: 1 });
});

test('requestBodyFromHistory restores saved fields and falls back for bad data', () => {
  const fallback = emptyRequestBody('raw', 'application/json');
  const restored = requestBodyFromHistory({ mode: 'form-urlencoded', fields: [{ name: 'a', value: '1' }, { key: 'b', enabled: false }], file: { name: 'f.bin', size: 3 } }, fallback);
  assert.equal(restored.mode, 'form-urlencoded');
  assert.deepEqual(restored.fields, [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '', enabled: false }]);
  assert.equal(restored.file?.name, 'f.bin');
  const bad = requestBodyFromHistory({ mode: 'nope', format: 'nope', fields: 5 }, fallback);
  assert.equal(bad.mode, 'raw');
  assert.deepEqual(bad.fields, []);
  assert.equal(bad.file, null);
});

test('effectiveBodyMediaType and requestBodyText', () => {
  assert.equal(effectiveBodyMediaType(emptyRequestBody()), '');
  assert.equal(effectiveBodyMediaType(emptyRequestBody('form-urlencoded')), 'application/x-www-form-urlencoded');
  assert.equal(effectiveBodyMediaType(emptyRequestBody('graphql')), 'application/json');
  assert.equal(effectiveBodyMediaType({ ...emptyRequestBody('raw'), value: '{"a":1}' }), 'application/json');
  assert.equal(effectiveBodyMediaType({ ...emptyRequestBody('raw'), value: '<a/>' }), 'application/xml');
  assert.equal(effectiveBodyMediaType({ ...emptyRequestBody('binary'), mediaType: '' }), 'application/octet-stream');
  assert.equal(requestBodyText({ ...emptyRequestBody('raw'), value: 'x' }), 'x');
  assert.equal(requestBodyText({ ...emptyRequestBody('form-urlencoded'), fields: [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '2', enabled: false }, { key: '', value: '3', enabled: true }] }), 'a=1');
  assert.equal(requestBodyText(emptyRequestBody('none')), '');
});

test('graphqlBodyValue tolerates bad variables', () => {
  assert.equal(graphqlBodyValue({ ...emptyRequestBody('graphql'), query: '{a}', variables: '{"x":1}' }), '{"query":"{a}","variables":{"x":1}}');
  assert.equal(graphqlBodyValue({ ...emptyRequestBody('graphql'), query: '{a}', variables: 'oops' }), '{"query":"{a}","variables":{}}');
});

test('resolveRequestBodyVariables resolves every text part', () => {
  const body = { ...emptyRequestBody('raw', 'application/{{t}}'), value: '{{v}}', fields: [{ key: '{{k}}', value: '{{v}}', enabled: true }], query: '{{q}}' };
  const out = resolveRequestBodyVariables(body, (s) => s.replaceAll('{{', '<').replaceAll('}}', '>'));
  assert.equal(out.mediaType, 'application/<t>');
  assert.equal(out.fields[0].key, '<k>');
  assert.equal(out.query, '<q>');
});

test('schemaExample covers the schema kinds', () => {
  assert.equal(schemaExample({ example: 5 }), 5);
  assert.equal(schemaExample({ enum: ['a', 'b'] }), 'a');
  assert.equal(schemaExample({ default: 'd' }), 'd');
  assert.deepEqual(schemaExample({ type: 'array', items: { type: 'boolean' } }), [false]);
  assert.equal(schemaExample({ type: 'number' }), 0);
  assert.equal(schemaExample({ type: 'string', format: 'date' }), new Date().toISOString().slice(0, 10));
  assert.equal(schemaExample(null), '');
});

test('custom request headers: parse, print and content type', () => {
  assert.deepEqual(parseCustomRequestHeaders('A: 1\nbad line\n: x\nB:2\r\nC: a:b'), [
    { key: 'A', value: '1', enabled: true }, { key: 'B', value: '2', enabled: true }, { key: 'C', value: 'a:b', enabled: true }]);
  assert.equal(customRequestHeaderText([{ key: 'A', value: '1' }, { key: 'B', value: 2, enabled: false }, { key: 3 }]), 'A: 1');
  assert.equal(customRequestContentType('x: 1\nContent-Type: text/csv'), 'text/csv');
  assert.equal(customRequestContentType([{ key: 'Content-Type', value: 'a/b' }, { key: 'content-type', value: 'c/d' }, { key: 'content-type', value: 'e/f', enabled: false }]), 'c/d');
  assert.equal(customRequestContentType(5), '');
});
