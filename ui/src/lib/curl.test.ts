import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCurlCommand } from './curl.ts';

test('a plain GET', () => {
  const r = parseCurlCommand("curl 'https://api.test/v1/items?x=1'");
  assert.equal(r.method, 'GET');
  assert.equal(r.url, 'https://api.test/v1/items?x=1');
  assert.equal(r.name, 'GET /v1/items');
  assert.equal(r.body.mode, 'none');
});

test('JSON POST with a bearer token moves the token out of the headers', () => {
  const r = parseCurlCommand(`curl -X POST https://api.test/a -H "Content-Type: application/json" -H "Authorization: Bearer abc123" -d '{"a":1}'`);
  assert.equal(r.method, 'POST');
  assert.equal(r.auth, 'bearer');
  assert.equal(r.token, 'abc123');
  assert.equal(r.headers, 'Content-Type: application/json');
  assert.equal(r.body.mode, 'raw');
  assert.equal(r.body.value, '{"a":1}');
});

test('data without -X implies POST; form, urlencoded and binary bodies are recognised', () => {
  assert.equal(parseCurlCommand("curl https://h.test/a -d 'x=1'").method, 'POST');
  const form = parseCurlCommand("curl https://h.test/a -F 'name=v' -F 'file=@/tmp/a.png'");
  assert.equal(form.body.mode, 'multipart');
  assert.deepEqual(form.body.multipartFields.map((f) => f.kind), ['text', 'file']);
  const enc = parseCurlCommand("curl https://h.test/a --data-urlencode 'a=1' --data-urlencode 'b=2'");
  assert.equal(enc.body.mode, 'form-urlencoded');
  assert.deepEqual(enc.body.fields.map((f) => f.key), ['a', 'b']);
  assert.equal(parseCurlCommand("curl https://h.test/a --data-binary '@/tmp/x'").body.mode, 'binary');
});

test('line continuations, curl.exe and a missing URL', () => {
  const r = parseCurlCommand('curl.exe -X DELETE \\\n  https://h.test/x/1');
  assert.equal(r.method, 'DELETE');
  assert.equal(r.url, 'https://h.test/x/1');
  assert.equal(parseCurlCommand('curl -X GET').name, 'Imported curl request');
});
