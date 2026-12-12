'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../../lib/storage');
const { validateRule, extractValue, applyRules, createCaptureStore, parsePath, MASK } = require('../../lib/run/capture');

const rule = (extra) => validateRule({ name: 'orderId', source: 'body', path: 'data.id', scope: 'run', ...extra }).value;
const fakeSecrets = () => {
  const map = new Map();
  return { map, set: (k, v) => map.set(k, v), get: (k) => map.get(k) || '', delete: (k) => map.delete(k) };
};
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-capture-')), 'captures.json');

test('rules are checked: name, source, scope, path and pattern', () => {
  assert.deepEqual(validateRule({ name: 'orderId', source: 'body', path: 'data.items[0].id', scope: 'run' }).problems, []);
  assert.ok(validateRule({ name: '1bad', source: 'body', path: 'a' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'cookie' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'body', path: 'a', scope: 'forever' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'body' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'body', path: '__proto__.polluted' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'body', regex: '(a+)+$' }).problems.length);
  assert.ok(validateRule({ name: 'x', source: 'header', header: 'bad header!' }).problems.length);
  const existing = [{ id: 'capture:1', name: 'orderId' }];
  assert.ok(validateRule({ name: 'ORDERID', source: 'status' }, existing).problems.length);
  assert.deepEqual(validateRule({ name: 'orderId', source: 'status' }, existing, 'capture:1').problems, []);
});

test('a name that looks like a credential is always kept as a secret', () => {
  assert.equal(validateRule({ name: 'authToken', source: 'body', path: 'a' }).value.secret, true);
  assert.equal(validateRule({ name: 'x', source: 'body', path: 'password' }).value.secret, true);
  assert.equal(validateRule({ name: 'orderId', source: 'body', path: 'id' }).value.secret, false);
});

test('paths read nested properties and array positions only', () => {
  assert.deepEqual(parsePath('data.items[0].id'), ['data', 'items', '0', 'id']);
  assert.equal(parsePath('a..b'), null);
  assert.equal(parsePath('constructor.name'), null);
});

test('values come from the body, a header or the status', () => {
  const response = { status: 201, headers: { Location: '/orders/77', 'X-Req': 'abc' }, body: '{"data":{"id":"o-9","items":[{"n":3}],"ok":true,"obj":{}}}' };
  assert.deepEqual(extractValue(rule({ path: 'data.id' }), response), { value: 'o-9' });
  assert.deepEqual(extractValue(rule({ path: 'data.items[0].n' }), response), { value: '3' });
  assert.deepEqual(extractValue(rule({ path: 'data.ok' }), response), { value: 'true' });
  assert.deepEqual(extractValue({ source: 'status' }, response), { value: '201' });
  assert.deepEqual(extractValue({ source: 'header', header: 'location' }, response), { value: '/orders/77' });
  assert.deepEqual(extractValue({ source: 'header', header: 'Location', regex: '/orders/(\\d+)' }, response), { value: '77' });
  assert.deepEqual(extractValue({ source: 'body', path: '', regex: '"id":"([^"]+)"' }, response), { value: 'o-9' });
  assert.ok(extractValue(rule({ path: 'data.missing' }), response).error);
  assert.ok(extractValue(rule({ path: 'data.obj' }), response).error);
  assert.ok(extractValue(rule({ path: 'data.id' }), { body: 'not json' }).error);
  assert.ok(extractValue({ source: 'header', header: 'Nope' }, response).error);
});

test('applyRules tags each value with the environment and skips other operations', () => {
  const rules = [rule({ operationId: 'op-a' }), rule({ name: 'other', operationId: 'op-b' })];
  const { captured, errors } = applyRules(rules, { status: 200, headers: {}, body: '{"data":{"id":"o-1"}}' }, { operationId: 'op-a', environmentId: 'env-1', now: 5 });
  assert.equal(errors.length, 0);
  assert.deepEqual(captured, [{ name: 'orderId', value: 'o-1', scope: 'run', secret: false, sourceEnvironmentId: 'env-1', capturedAt: 5 }]);
});

test('a value captured by one request is available to the next, in the same environment', () => {
  const store = createCaptureStore({});
  store.put(applyRules([rule()], { body: '{"data":{"id":"o-1"}}' }, { environmentId: 'env-1' }).captured);
  assert.deepEqual(store.get('orderId', 'env-1'), { value: 'o-1', secret: false });
  assert.deepEqual(store.get('ORDERID', 'env-1'), { value: 'o-1', secret: false });
});

test('using a captured value in another environment is blocked, with a reason', () => {
  const store = createCaptureStore({});
  store.put(applyRules([rule()], { body: '{"data":{"id":"o-1"}}' }, { environmentId: 'staging' }).captured);
  const refused = store.get('orderId', 'production');
  assert.match(refused.error, /different environment/);
  assert.match(store.get('neverCaptured', 'production').error, /not been captured/);
});

test('run values are forgotten with the session; environment values are saved', () => {
  const file = tmpFile();
  const first = createCaptureStore({ file, storage });
  first.put([{ name: 'a', value: '1', scope: 'run', secret: false, sourceEnvironmentId: 'e', capturedAt: 1 },
    { name: 'b', value: '2', scope: 'environment', secret: false, sourceEnvironmentId: 'e', capturedAt: 1 }]);
  const second = createCaptureStore({ file, storage });
  assert.ok(second.get('a', 'e').error);
  assert.equal(second.get('b', 'e').value, '2');
});

test('a secret capture goes to the secrets store; the file and the list never hold its value', () => {
  const file = tmpFile();
  const secrets = fakeSecrets();
  const store = createCaptureStore({ file, storage, secrets });
  store.put([{ name: 'sessionKey', value: 'FAKE-SECRET-VALUE', scope: 'environment', secret: true, sourceEnvironmentId: 'e', capturedAt: 1 }]);
  assert.ok(![...secrets.map.values()].every((v) => v !== 'FAKE-SECRET-VALUE'));
  assert.ok(!fs.readFileSync(file, 'utf8').includes('FAKE-SECRET-VALUE'));
  assert.deepEqual(store.get('sessionKey', 'e'), { value: 'FAKE-SECRET-VALUE', secret: true });
  assert.equal(store.list('e')[0].value, MASK);
  assert.ok(!JSON.stringify(store.list('e')).includes('FAKE-SECRET-VALUE'));
  store.clearAll();
  assert.equal(secrets.map.size, 0);
});

test('in the address a captured or dynamic value is encoded; in headers and bodies it is not', () => {
  const { substituteRun } = require('../../lib/run/substitute');
  const store = createCaptureStore({});
  store.put([{ name: 'path', value: 'a/b c', scope: 'run', secret: false, sourceEnvironmentId: 'e', capturedAt: 1 }]);
  const r = substituteRun({ url: 'http://x/o/{{$capture.path}}?q={{$randomString(5)}}', headers: { H: '{{$capture.path}}' }, body: { b: '{{$capture.path}}' } },
    { captures: store, environmentId: 'e', seed: 1 });
  assert.deepEqual(r.problems, []);
  assert.match(r.run.url, /^http:\/\/x\/o\/a%2Fb%20c\?q=[A-Za-z0-9]{5}$/);
  assert.equal(r.run.headers.H, 'a/b c');
  assert.equal(r.run.body.b, 'a/b c');
});

test('one unknown token stops the substitution and the request is returned unchanged', () => {
  const { substituteRun } = require('../../lib/run/substitute');
  const run = { url: 'http://x/{{$uuid}}', headers: { A: '{{$nope}}' }, body: null };
  const r = substituteRun(run, { seed: 1 });
  assert.equal(r.problems.length, 1);
  assert.equal(r.run, run);
});
