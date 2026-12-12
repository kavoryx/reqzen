import assert from 'node:assert/strict';
import test from 'node:test';
import { graphqlResultClass, parseGraphqlResult } from './result.ts';

const cls = (status: number, body: unknown) => graphqlResultClass(status, parseGraphqlResult(body));

test('success, partial, failed, 401 and malformed responses', () => {
  assert.equal(cls(200, '{"data":{"a":1}}'), 'success');
  assert.equal(cls(200, '{"data":{"a":1,"b":null},"errors":[{"message":"b","path":["b"]}]}'), 'partial');
  assert.equal(cls(200, '{"data":null,"errors":[{"message":"x"}]}'), 'failed');
  assert.equal(cls(401, '{"errors":[{"message":"Unauthorized"}]}'), 'failed');
  assert.equal(cls(200, 'not json'), 'failed');
  assert.equal(cls(200, '{"data":null}'), 'failed');
});

test('errors carry message, path and extensions code', () => {
  const parsed = parseGraphqlResult('{"data":{"a":1},"errors":[{"message":"No access","path":["a","b",0],"extensions":{"code":"FORBIDDEN"}},"plain"]}');
  assert.deepEqual(parsed.errors, [
    { message: 'No access', path: 'a.b.0', code: 'FORBIDDEN' },
    { message: 'plain', path: '', code: '' },
  ]);
});

test('an object body is read the same as a string body', () => {
  assert.equal(cls(200, { data: { a: [] } }), 'success');
});
